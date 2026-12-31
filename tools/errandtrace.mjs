/**
 * The errands as Joystick mode meets them, traced for the native port (docs/native.md): the burger
 * joint's drive-through and the gas station's pump lane (game/drivethru.js, game/burgerrun.js), the
 * repair visit at the depot (game/depotrun.js, `opening.enter`), and the courier (game/parcels.js),
 * each reached the way the default path reaches it: by driving there on the stick. What is traced is
 * main.js's glue round them (`freeStops`, `canRepair`, `canFuel`, `resumeJob`, `routeTo` and
 * `scriptedRouteTo`, the depot's `onArrive`, the lots' `onServed`, the courier's event block, the
 * `detoured` re-plan), copied below line for line, against `Game/Errands.swift`, which is the app's
 * copy of the same glue. The modules under it are tools/openingtrace.mjs's.
 *
 *   node tools/errandtrace.mjs --write-script      # the pilot drives the web once; its thumb -> the script file
 *   node tools/errandtrace.mjs --out errand-web.jsonl [--summary]
 *   node tools/errandtrace.mjs --diff errand-web.jsonl errand-native.jsonl
 *
 * `native/RocketRides/tools/errandtrace` writes the same from the Swift port (its header has the
 * commands). As tools/freetrace.mjs does, a pilot aims the thumb at junctions and kerbs once, on
 * the web, and what it did is written down as steps: the trace itself is open loop on both sides.
 *
 * The run, at 1/60 in main.js's order (the tick, L9296-L10230): the pedals, `boost.update` and the
 * bottomless tank, the taxi's brake (L9370: the depot run's hold too), `opening.update`, `freeStops`,
 * the two lots, the two lot trips, the depot run, `freeDrive.update`, `traffic.update`, the
 * `detoured` re-plan (L9597), the courier (L10148, behind `fareLoopHeld`), and the camera (the
 * vignette's while it holds it). No fare board: a stub stands in (no riders, one drop-off made so
 * the courier opens, a till that starts at $60). sim/collisions.js is left out of both sides, as
 * tools/freetrace.mjs does. The script: a package collected and delivered, the drive-through, the
 * pump, then a knock (hp 30) and the depot, its visit and the drive back out.
 *
 * `--diff`: every number to 1e-9, strings and booleans exactly.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);
const SCRIPT = arg('script', 'native/RocketRides/tools/errandtrace/script.json');

if (has('diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  let worst = 0;
  let worstAt = null;
  let first = null;
  let numbers = 0;
  const walk = (p, q, path, line) => {
    if (typeof p === 'number' && typeof q === 'number') {
      numbers += 1;
      // A heading is an angle: pi and -pi are the same one.
      let d = Math.abs(p - q);
      if (path.endsWith('.yaw')) d = Math.abs(Math.atan2(Math.sin(p - q), Math.cos(p - q)));
      if (d > worst) { worst = d; worstAt = { line, f: a[line].f, path, web: p, native: q }; }
      if (!(d <= 1e-9)) first ??= { line, f: a[line].f, path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) first ??= { line, f: a[line].f, path, web: p, native: q };
      return;
    }
    if (Array.isArray(p) !== Array.isArray(q)) { first ??= { line, path, web: 'array?', native: 'array?' }; return; }
    if (Array.isArray(p)) {
      if (p.length !== q.length) { first ??= { line, f: a[line].f, path: `${path}.length`, web: p.length, native: q.length }; return; }
      for (let k = 0; k < p.length; k++) walk(p[k], q[k], `${path}[${k}]`, line);
      return;
    }
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
      if (!(k in p) || !(k in q)) { first ??= { line, f: a[line].f, path: `${path}.${k}`, web: k in p, native: k in q }; continue; }
      walk(p[k], q[k], path ? `${path}.${k}` : k, line);
    }
  };
  if (a.length !== b.length) first = { lines: [a.length, b.length] };
  for (let line = 0; line < Math.min(a.length, b.length); line++) walk(a[line], b[line], '', line);
  console.log(JSON.stringify({ lines: [a.length, b.length], numbers, worst, worstAt, firstDivergence: first }, null, 1));
  process.exit(first ? 1 : 0);
}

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
const { createGarage } = await import('../src/city/garage.js');
const { burgerSite } = await import('../src/city/burgerjoint.js');
const { gasStationSite } = await import('../src/city/gasstation.js');
const { roadsideKind } = await import('../src/city/roadside.js');
const { nextIntersection } = await import('../src/city/grid.js');
const { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, setBridgeStunt } = await import('../src/sim/traffic.js');
const { TAXI_HP } = await import('../src/sim/collisions.js');
const route = await import('../src/game/route.js');
const { createCityCamera, PLAY_ZOOM, PHONE_PX_PER_UNIT, QUARTER_VIEW } = await import('../src/game/camera.js');
const { createOpening, entryPath } = await import('../src/game/opening.js');
const { createDriveThru } = await import('../src/game/drivethru.js');
const { GAS_BOOST_PRICE, GAS_RUSH, GAS_RUSH_DWELL } = await import('../src/game/gasboost.js');
const { createBurgerRun } = await import('../src/game/burgerrun.js');
const { createDepotRun } = await import('../src/game/depotrun.js');
const { createParcelSystem } = await import('../src/game/parcels.js');
const { createFreeDrive, headingToStick } = await import('../src/game/freedrive.js');
const { createBoost, BOOST_DURATION, BOOST_BURGER_REWARD, BOOST_PARCEL_REWARD } = await import('../src/game/boost.js');
const { DEAD_ZONE: STICK_DEAD_ZONE } = await import('../src/game/joystick.js');
const { setTapSites, intersectionCentre, BURGER_PRICE, REPAIR_PRICE } = await import('../src/game/fares.js');
const { setHeightField } = await import('../src/game/sightline.js');
const { popHighlight, POP_TIME } = await import('../src/game/selectpop.js');

const SEED = NATIVE_CITY;
const RUN = SEED;
const WIDTH = 852;
const HEIGHT = 393;
const dt = 1 / 60;
const opening0 = JSON.parse(readFileSync('native/RocketRides/Data/opening.json', 'utf8'));
const fares0 = JSON.parse(readFileSync('native/RocketRides/Data/fares.json', 'utf8'));
const game0 = JSON.parse(readFileSync('native/RocketRides/Data/game.json', 'utf8'));

// --- The camera: tools/freetrace.mjs's, steerToScreen in closed form ------------------------------
const aspect = WIDTH / HEIGHT;
const landscapeFit = HEIGHT / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT);
const INV_ROOT2 = 1 / Math.sqrt(2);
const SIN_ELEV = 0.92 / Math.sqrt(1 + 0.92 * 0.92 + 1);
const PPU = HEIGHT / (2 * (PLAY_ZOOM * (landscapeFit * (1 / QUARTER_VIEW.zoom))));
const steerToScreen = (dx, dz) => ({ x: (dx - dz) * INV_ROOT2 * PPU, y: (dx + dz) * (SIN_ELEV * INV_ROOT2) * PPU });

// --- The run --------------------------------------------------------------------------------------
function run({ pilot = null, steps = [], summary = false } = {}) {
  const layout = planTrades(createLayout(makeRng(SEED)), SEED);
  {
    const raw = Buffer.from(fares0.field.heights, 'base64');
    setHeightField({ ...fares0.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
    setTapSites(...fares0.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
  }
  const scene = new THREE.Scene();
  const garage = createGarage(layout.garageBlock, makeRng(SEED + 99), {
    sign: 'cutout', trim: true, flames: true, driveway: 'paved', exitLamp: true,
  });
  const burger = { site: burgerSite(layout.burgerBlock) };
  const gasPump = layout.roadsideBlock && roadsideKind(SEED) === 'gas' ? { site: gasStationSite(layout.roadsideBlock) } : null;
  const traffic = createTraffic(makeRng(RUN + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  setBridgeStunt(null);
  const taxi = traffic.taxi;
  taxi.hp = TAXI_HP;
  const controller = createCityCamera(aspect, { zoom: PLAY_ZOOM, target: [0, 0] });
  const boost = createBoost();
  const log = [];
  const ev = (e, more = {}) => log.push({ e, ...more });
  let doorShown = 0;

  // The fare board, stubbed: no riders, one drop-off made (so the courier opens), and a till.
  const fares = {
    state: { fares: [], money: 60, delivered: 1, gameOver: false },
    carrying: () => null,
    concealed: () => false,
    occupiedSpots: () => [],
    markDirected: () => true,
    charge(amount) { const taken = Math.min(amount, this.state.money); this.state.money -= taken; return taken; },
    credit(amount) { this.state.money += amount; },
  };
  const haptic = (name) => ev('haptic', { name });
  const popEarning = (amount) => ev('earning', { amount });
  const getaway = () => false;
  const race = null;
  const steerOn = true;
  const routeLookAhead = true;

  let stick = null;
  let pedal = null;
  let brakeHeld = false;
  const freeDrive = createFreeDrive({
    drawbridge: () => null, boxes: game0.boxes, posts: game0.posts, capsules: game0.capsules,
    locoHeld: () => boost.isActive() && !taxi.staged, gasHeld: () => boost.state.held && !taxi.staged,
    taxi, stick: () => (!stick || stick.len < STICK_DEAD_ZONE ? null : stick), toScreen: steerToScreen,
    live: () => !taxi.pendingTarget && !taxi.crashed, assist: true,
  });
  const opening = createOpening({
    site: garage.site, setDoor: (k) => { doorShown = k; garage.setDoor(k); }, taxi, taxiGroup: traffic.taxiGroup, cars: traffic.cars,
    controller, aspect: () => aspect, playZoom: PLAY_ZOOM, restFraming: () => ({ x: taxi.x, z: taxi.z }),
    onDrop: () => ev('drop'), onClear: () => ev('clear'),
    workshop: { start: () => ev('workshop-start'), stop: () => ev('workshop-stop') },
  });
  opening.settle();
  controller.cutTo(taxi.x, taxi.z, PLAY_ZOOM, 0, aspect);

  // --- main.js, copied (the line numbers are main.js's) -------------------------------------------
  let parcels = null;
  // L392
  function scriptedRouteTo(target, opts = {}) {
    const job = fares.state.fares.some((f) => f.target === target || f.dropoff === target)
      || Boolean(parcels?.state.parcels.some((p) => p.target === target || p.pickup === target
        || p.dropoff === target));
    return routeTo(target, { ...opts, scripted: !job });
  }
  // L4588
  function onwardFrom(target) {
    if (!routeLookAhead) return null;
    const fare = fares.state.fares.find((f) => f.stage === 'waiting' && f.target === target);
    return fare?.dropoff ?? null;
  }
  // L4622, without `along` (the street tap: dead in Joystick mode) and the bot.
  function routeTo(target, { via = null, maxDetour, onto = target?.onto ?? null, scripted = false } = {}) {
    const car = traffic.taxi;
    if (steerOn && !scripted && !(car.pendingTarget && target === car.pendingTarget)) return true;
    const plan = (from) => (via
      ? route.findRouteVia(from, via, target, { maxDetour, onto })
      : onto !== null
        ? route.findRouteOnto(from, target, onto)
        : route.findRoute(from, target));
    const origin = route.planOrigin(car);
    const r = plan(origin);
    if (!r) return false;
    const crossing = route.crossingOrigin(car);
    const late = crossing && plan(crossing);
    const takeLate = late && late[0] !== car.d && late.length < r.length + 1;
    const onward = onwardFrom(target);
    car.route = route.carryOn(r, target, onward, origin.d);
    car.routeConsumed = false;
    car.lateTurn = takeLate ? route.carryOn(late, target, onward, crossing.d) : null;
    car.pendingTarget = target;
    car.parked = false;
    return true;
  }
  // L4891
  function resumeJob(handBack) {
    const riding = fares.carrying();
    if (riding) {
      if (routeTo(riding.target)) fares.markDirected(riding, { pop: false });
      return;
    }
    if (!handBack) return;
    const live = [
      ...fares.state.fares.map((f) => f.target),
      ...(parcels?.state.parcels.map((p) => p.target) ?? []),
    ];
    if (live.includes(handBack)) routeTo(handBack);
  }
  // L1669
  parcels = createParcelSystem(makeRng(RUN + 255), scene, {
    foodPickups: {
      food: burger ? { i: burger.site.bi + 1, j: burger.site.bj + 1 } : null,
      donut: opening0.foodPickups.donut ?? null,
    },
    towardHud: null,
  });
  // L1698
  const driveThru = burger ? createDriveThru({ site: burger.site, cars: traffic.cars, rng: makeRng(RUN + 311) }) : null;
  const burgerRun = driveThru
    ? createBurgerRun({
      site: burger.site, lot: driveThru, taxi: traffic.taxi, routeTo: scriptedRouteTo,
      onServed: () => {
        ev('topup', { amount: BOOST_BURGER_REWARD });
        const paid = fares.charge(BURGER_PRICE);
        if (paid > 0) popEarning(-paid);
        haptic('burger');
      },
      onFinish: (handBack) => resumeJob(handBack),
    })
    : null;
  const GAS_ENTER_CHANCE = 0.2;
  const GAS_DWELL = 4.0;
  const gasLot = gasPump
    ? createDriveThru({
      site: gasPump.site, cars: traffic.cars, rng: makeRng(RUN + 319), enterChance: GAS_ENTER_CHANCE,
      dwells: { ambient: [GAS_DWELL], taxi: [GAS_RUSH_DWELL] }, serveOnArrival: true, rush: GAS_RUSH,
    })
    : null;
  const tankMissing = () => Math.max(0, 1 - (boost.state.fuel + boost.state.pending) / BOOST_DURATION);
  const gasRun = gasLot
    ? createBurgerRun({
      site: gasPump.site, lot: gasLot, taxi: traffic.taxi, routeTo: scriptedRouteTo,
      onServed: () => {
        if (fares.state.money < GAS_BOOST_PRICE) return;
        ev('gas-boost');
        // The fill's `boost.topUp`, logged: the tank is bottomless here, as on the default path.
        ev('topup', { amount: tankMissing() });
        popEarning(-fares.charge(GAS_BOOST_PRICE));
        ev('label', { text: 'Turbo gas!' });
        haptic('burger');
      },
      onFinish: (handBack) => resumeJob(handBack),
    })
    : null;
  const lotRuns = [burgerRun, gasRun].filter(Boolean);
  const lotRunActive = () => lotRuns.some((r) => r.active());
  const activeLotRun = () => lotRuns.find((r) => r.active()) ?? null;
  let repairUsed = false;
  // L1810
  const depotRun = createDepotRun({
    site: garage.site, mouth: entryPath(garage.site).mouth, farMouth: entryPath(garage.site, 'far')?.mouth ?? null,
    cars: traffic.cars, taxi: traffic.taxi, routeTo: scriptedRouteTo,
    onArrive: (s0, handBack, side, free = false) => {
      if (free && opening && !opening.visiting() && opening.phase() === 'done') {
        haptic('pick');
        ev('depot-call-hide');
        repairUsed = true;
      }
      if (!opening?.enter(s0, {
        side,
        onRepair: () => {
          traffic.taxi.hp = TAXI_HP;
          ev('repaired');
        },
        onRelease: () => {
          if (!traffic.taxi.pendingTarget) resumeJob(handBack);
          const paid = fares.charge(REPAIR_PRICE);
          if (paid > 0) popEarning(-paid);
        },
        onDone: () => ev('hold-clocks', { held: opening.visiting() }),
      })) return false;
      traffic.taxi.pendingTarget = null;
      ev('hold-clocks', { held: opening.visiting() });
      ev('hideout');
      return true;
    },
  });
  // L4846
  const FREE_LOT_NEAR = 24;
  const FREE_BECKON = 18;
  const FREE_CATCH_IN = 1.6;
  function canRepair() {
    if (!depotRun || !opening || opening.running() || opening.visiting()) return false;
    if (getaway() || race?.busy()) return false;
    if (traffic.taxi.staged || traffic.taxi.hp >= TAXI_HP) return false;
    return !fares.carrying();
  }
  function freeStops() {
    const t = traffic.taxi;
    const free = Boolean(freeDrive?.active()) && !t.staged && !t.crashed && !fares.state.gameOver;
    const near = (site) => Math.hypot(t.x - site.entry.x, t.z - site.entry.z) < FREE_LOT_NEAR;
    const lotsOpen = free && !getaway() && !race?.busy() && !lotRunActive();
    burgerRun?.arm(lotsOpen && near(burger.site));
    gasRun?.arm(lotsOpen && near(gasPump.site) && fares.state.money >= GAS_BOOST_PRICE);
    if (!depotRun || !opening) return;
    const site = garage.site;
    const close = free && canRepair() && Math.hypot(t.x - site.kerbX, t.z - site.doorZ) < FREE_BECKON;
    opening.beckon(close);
    depotRun.arm(close);
    if (close) {
      const n = opening.nearIn(t.x, t.z);
      if (n && n.dist < FREE_CATCH_IN && n.s >= n.kerb) depotRun.arrive(n.s, n.side);
    }
  }
  let driveThruVoice = null;
  // main.js L1691: `flashTaxi()`'s age, and the level it hands `setTaxiHighlight`.
  let taxiFlashAge = null;
  let taxiFlash = 0;
  const lotOut = (lot) => ({
    clock: lot.state.clock(), served: lot.state.served(), ticket: lot.state.ticket()?.stage ?? null,
    queue: lot.state.queue.map((q) => ({ s: q.s, v: q.v, next: q.next, wait: q.wait, dwell: q.dwell, held: q.held, taxi: q.car === taxi })),
  });
  const runOut = (r) => ({ stage: r.state.stage, clock: r.state.clock, tries: r.state.tries, paid: r.state.paid, back: Boolean(r.state.handBack) });
  const pinOut = (pin) => ({ vis: pin.group.visible, pos: pin.group.position.toArray(), postScale: pin.postGroup.scale.x,
    ringVis: pin.ring.group.visible, ringScale: pin.ring.group.scale.x });
  const parcelOut = (p) => ({ pi: p.pickup.i, pj: p.pickup.j, di: p.dropoff.i, dj: p.dropoff.j, kind: p.kind, value: p.value, stage: p.stage });

  const lines = [];
  const frames = pilot ? pilot.frames : steps.frames;
  for (let f = 0; f < frames; f++) {
    // The thumb: the pilot's (authoring) or the script's.
    const want = pilot ? pilot.at(f, { taxi, parcels, opening, depotRun, burgerRun, gasRun, garage, burger, gasPump }) : null;
    const todo = pilot ? (want ? [want] : []) : steps.list.filter((s) => s.f === f);
    for (const s of todo) {
      if ('stick' in s) stick = s.stick ? { dx: s.stick[0], dy: s.stick[1], len: Math.hypot(s.stick[0], s.stick[1]) } : null;
      if ('hp' in s) taxi.hp = s.hp;
      if ('at' in s) freeDrive.place(...s.at);
      if ('pedal' in s && s.pedal !== pedal) {
        if (pedal === 'gas') boost.release();
        if (pedal === 'brake') brakeHeld = false;
        pedal = s.pedal;
        if (pedal === 'gas') {
          brakeHeld = false;
          taxi.stalled = false;
          if (boost.press() && !taxi.crashed) taxi.wheelieT = 0;
        } else if (pedal === 'brake') {
          brakeHeld = true;
          boost.release();
        }
      }
    }
    boost.update(dt);
    boost.state.fuel = BOOST_DURATION;
    boost.setTrickle(false);
    taxi.boost = boost.isEngaged() && !taxi.staged;
    taxi.boostEasing = boost.isCoolingDown();
    // L9370
    taxi.braking = brakeHeld || Boolean(depotRun?.holdsTaxi());
    // L9461
    opening?.update(dt);
    // L9493-9504
    freeStops();
    driveThru?.update(dt);
    gasLot?.update(dt);
    burgerRun?.update(dt);
    gasRun?.update(dt);
    {
      const inLot = Boolean(burgerRun?.holdsTaxi());
      if (inLot && driveThruVoice == null) { driveThruVoice = true; ev('speaker', { on: true }); }
      if (!inLot && driveThruVoice != null) { driveThruVoice = null; ev('speaker', { on: false }); }
    }
    depotRun?.update(dt);
    // L9520-9535
    freeDrive.update(dt);
    taxi.stickNudge = 0;
    traffic.update(dt);
    // L9597
    if (traffic.taxi.detoured) {
      traffic.taxi.detoured = false;
      if (traffic.taxi.pendingTarget) {
        ev('detoured');
        if (activeLotRun()) activeLotRun().reroute(null);
        else if (depotRun?.active()) depotRun.reroute(null);
        else routeTo(traffic.taxi.pendingTarget);
      }
    }
    // L10148
    const held = Boolean(opening?.running());
    for (const { type, parcel, at } of (parcels && !held
      ? parcels.update(dt, traffic.taxi, {
        fareSpots: fares.occupiedSpots(), delivered: fares.state.delivered, over: fares.state.gameOver, concealed: fares.concealed(),
      })
      : [])) {
      if (type === 'spawned') ev('spawned', { p: parcelOut(parcel) });
      if (type === 'pickup') {
        if (traffic.taxi.pendingTarget === parcel.pickup) {
          traffic.taxi.route = [];
          traffic.taxi.pendingTarget = null;
        }
        ev('flash');
        taxiFlashAge = 0;
        haptic('parcel-in');
      } else if (type === 'loaded') {
        ev('cargo', { kind: at?.cargo ?? null, at: at ? [at.x, at.y, at.z, at.yaw] : null });
      } else if (type === 'delivered') {
        if (traffic.taxi.pendingTarget === parcel.dropoff) {
          traffic.taxi.route = [];
          traffic.taxi.pendingTarget = null;
        }
        ev('cargo', { kind: null, at: null });
        haptic('parcel-out');
        fares.credit(parcel.value);
        popEarning(parcel.value);
        ev('topup', { amount: BOOST_PARCEL_REWARD });
      }
    }
    // L10230: the taxi's flourish, on the select pop's envelope (`flashTaxi` above).
    if (taxiFlashAge !== null) {
      if (taxiFlashAge >= POP_TIME) {
        taxiFlash = 0;
        taxiFlashAge = null;
      } else {
        taxiFlash = popHighlight(taxiFlashAge);
        taxiFlashAge += dt;
      }
    }
    // L9800: the camera, the vignette's while it holds it.
    if (opening.holdsCamera()) opening.frameCamera(dt);
    else controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect);

    const o = {
      f,
      taxi: { x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, hp: taxi.hp, staged: Boolean(taxi.staged), state: taxi.state, d: taxi.d,
        i: taxi.i, j: taxi.j, route: [...taxi.route], pending: taxi.pendingTarget ? [taxi.pendingTarget.i, taxi.pendingTarget.j] : null,
        parked: Boolean(taxi.parked), braking: Boolean(taxi.braking), free: freeDrive.active() },
      opening: { phase: opening.phase(), visiting: opening.visiting(), holds: opening.holdsCamera(), door: doorShown },
      lots: { burger: lotOut(driveThru), gas: lotOut(gasLot) },
      runs: { burger: runOut(burgerRun), gas: runOut(gasRun),
        depot: { active: depotRun.state.active, clock: depotRun.state.clock, tries: depotRun.state.tries, approached: depotRun.state.approached,
          holding: depotRun.state.holding, held: depotRun.state.held, back: Boolean(depotRun.state.handBack) } },
      canRepair: canRepair(), repairUsed,
      parcels: { elapsed: parcels.state.elapsed, delivered: parcels.state.delivered, earned: parcels.state.earned, next: parcels.state.nextSpawnAt,
        list: parcels.state.parcels.map(parcelOut), pickup: pinOut(parcels.slots[0].pickup), dropoff: pinOut(parcels.slots[0].dropoff) },
      money: fares.state.money,
      flash: taxiFlash,
      events: log.splice(0),
    };
    if (f % 3 === 0 || o.events.length) lines.push(JSON.stringify(o));
    if (summary && (f % 60 === 0 || o.events.some((e) => e.e !== 'haptic') || (has('fine') && f % 6 === 0))) {
      console.log(`${(f / 60).toFixed(2).padStart(6)} x ${taxi.x.toFixed(1).padStart(6)} z ${taxi.z.toFixed(1).padStart(6)} v ${taxi.v.toFixed(1).padStart(5)} `
        + `${opening.phase()} ${burgerRun.state.stage}/${gasRun.state.stage}/${depotRun.state.active ? 'depot' : '-'} hp ${taxi.hp} $${fares.state.money} `
        + `${o.events.map((e) => e.e).join(' ')}${has('fine') ? ` yaw ${(taxi.yaw * 180 / Math.PI).toFixed(0)} ${pedal} act ${freeDrive.active()} drift ${freeDrive.debug.drifting} brk ${taxi.braking} stick ${stick ? stick.dx.toFixed(0) + ',' + stick.dy.toFixed(0) : '-'} pend ${taxi.pendingTarget ? 'y' : 'n'} ${pilot?.debug?.() ?? ''}` : ''}`);
    }
  }
  return lines;
}

// --- The pilot (authoring only) -------------------------------------------------------------------
//
// Legs in turn: each plans junction centres to aim at off the router, then the points that take the
// taxi up the kerb, and the pilot moves on once a leg's `done` says so. The thumb is quantised to 5°
// and written down only when it changes, so the script is short and both sides read the same numbers.
function makePilot() {
  const legs = [];
  let k = -1;
  let pts = [];
  let p = 0;
  let last = null;
  let lastPedal;
  let started = 0;
  const junctions = (taxi, target, onto) => {
    const from = route.planOrigin(taxi);
    const steps = onto != null ? route.findRouteOnto(from, target, onto) : route.findRoute(from, target);
    const out = [];
    let i = from.i;
    let j = from.j;
    out.push([intersectionCentre(i, j).x, intersectionCentre(i, j).z]);
    for (const d of steps ?? []) {
      const n = nextIntersection(d, i, j);
      if (!n) break;
      i = n.i; j = n.j;
      const c = intersectionCentre(i, j);
      out.push([c.x, c.z]);
    }
    return out;
  };
  // The kerbside lane a lot's mouth opens off, then up the lot's own path to just past its kerb.
  // Set down in the mouth, half turned in (`at`): the way there is tools/freetrace.mjs's to trace, and a
  // pilot that drove it stuck on a wall as soon as the walls changed.
  const lotLeg = (key) => ({
    at: (w) => {
      const { path, enterS } = w[key].site;
      const q = path.at(enterS * 0.7);
      const t = path.tangentAt(enterS * 0.7);
      return [q.x, q.z, Math.atan2(-t.z, t.x)];
    },
    plan: (w) => {
      const site = w[key].site;
      const at = (s) => { const q = site.path.at(s); return [q.x, q.z]; };
      return [[...at(site.enterS + 0.5), { reach: 1, vmax: 4 }], [...at(site.enterS + 4), { reach: 1, vmax: 4 }]];
    },
    done: (w) => w[key === 'burger' ? 'burgerRun' : 'gasRun'].state.stage === 'off' && w.since > 3
      && !w.taxi.staged && w.ran,
  });
  legs.push({
    plan: (w) => junctions(w.taxi, w.parcels.state.parcels[0].pickup),
    done: (w) => w.parcels.state.parcels[0]?.stage === 'carried',
  });
  legs.push({
    plan: (w) => junctions(w.taxi, w.parcels.state.parcels[0].dropoff),
    done: (w) => w.parcels.state.parcels.length === 0,
  });
  legs.push(lotLeg('burger'));
  legs.push(lotLeg('gasPump'));
  legs.push({
    hp: 30,
    at: (w) => {
      const path = entryPath(w.garage.site);
      const s = path.fillet.length * 0.3;
      const t = path.tangentAt(s);
      return [path.at(s).x, path.at(s).z, Math.atan2(-t.z, t.x)];
    },
    plan: (w) => {
      const site = w.garage.site;
      const path = entryPath(site);
      const at = (s) => { const q = path.at(s); return [q.x, q.z]; };
      return [[...at(path.fillet.length * 0.5), { reach: 1, vmax: 4 }], [...at(path.fillet.length + 1.5), { reach: 0.6, vmax: 3 }]];
    },
    done: (w) => w.opening.phase() === 'done' && w.since > 8 && w.visited,
  });
  let ran = false;
  let visited = false;
  let heldAt = 0;
  return {
    debug: () => (pts[p] ? `-> ${pts[p][0].toFixed(1)},${pts[p][1].toFixed(1)} leg ${k}` : `leg ${k}`),
    frames: 60 * 240,
    at(f, w) {
      const taxi = w.taxi;
      if (w.burgerRun.state.stage === 'inlot' || w.gasRun.state.stage === 'inlot') ran = true;
      if (w.opening.visiting()) visited = true;
      const since = (f - started) / 60;
      if (k < 0 || (k < legs.length && legs[k].done({ ...w, since, ran, visited }))) {
        k += 1;
        ran = false;
        visited = false;
        started = f;
        if (k >= legs.length) { last = null; return { stick: null, pedal: null, f }; }
        if (legs[k].hp != null) { taxi.hp = legs[k].hp; }
        if (!w.parcels.state.parcels.length && k < 2) { k -= 1; started = f; return null; }
        const set = legs[k].at?.(w);
        pts = legs[k].plan(w);
        p = 0;
        const out = { f, ...(legs[k].hp != null ? { hp: legs[k].hp } : {}), ...(set ? { at: set } : {}) };
        return Object.keys(out).length > 1 ? out : null;
      }
      if (k >= legs.length) return null;
      if (taxi.staged) {
        if (last === null && lastPedal === null) return null;
        last = null;
        lastPedal = null;
        return { f, stick: null, pedal: null };
      }
      while (p < pts.length && Math.hypot(pts[p][0] - taxi.x, pts[p][1] - taxi.z) < (pts[p][2]?.reach ?? 6)) p += 1;
      if (p >= pts.length) {
        if (last === null && lastPedal === null) return null;
        last = null;
        lastPedal = null;
        return { f, stick: null, pedal: null };
      }
      const yaw = Math.atan2(-(pts[p][1] - taxi.z), pts[p][0] - taxi.x);
      const q = Math.round((yaw * 180) / Math.PI / 5) * 5;
      // A point with a `vmax` is come at slowly: the brake over it, the gas well under it, else coast.
      const vmax = pts[p][2]?.vmax;
      const pedalWant = vmax == null ? 'gas' : taxi.v > vmax ? 'brake' : taxi.v < vmax - 2 ? 'gas' : null;
      const out = { f };
      // Braking with the stick asking for a turn is the handbrake drift, and with no stick the lane
      // model has the car (and brakes it gently): so the thumb holds the way the car is pointing.
      // And the brake waits a third of a second on it, or the turn just made still reads as asking.
      let pedalNow = pedalWant;
      if (pedalWant === 'brake') {
        if (last !== 'held') {
          const h = headingToStick(taxi.yaw, steerToScreen, 0);
          out.stick = [h.x * 30, h.y * 30];
          last = 'held';
          heldAt = f;
        }
        if (f - heldAt < 20) pedalNow = null;
      } else if (q !== last) {
        const h = headingToStick((q * Math.PI) / 180, steerToScreen, 0);
        out.stick = [h.x * 30, h.y * 30];
        last = q;
      }
      if (pedalNow !== lastPedal) { out.pedal = pedalNow; lastPedal = pedalNow; }
      return Object.keys(out).length > 1 ? out : null;
    },
  };
}

if (has('write-script')) {
  const pilot = makePilot();
  const list = [];
  const at = pilot.at.bind(pilot);
  pilot.at = (f, w) => { const s = at(f, w); if (s) list.push(s); return s; };
  run({ pilot, summary: has('summary') });
  mkdirSync(SCRIPT.replace(/\/[^/]*$/, ''), { recursive: true });
  // The run ends four seconds after the pilot's last word (the visit's drive back out, settled).
  const frames = Math.min(pilot.frames, list[list.length - 1].f + 240);
  writeFileSync(SCRIPT, `${JSON.stringify({ frames, steps: list })}\n`);
  console.log(`${SCRIPT}: ${list.length} steps over ${frames} frames`);
  process.exit(0);
}

const script = JSON.parse(readFileSync(SCRIPT, 'utf8'));
const lines = run({ steps: { frames: script.frames, list: script.steps }, summary: has('summary') });
const out = arg('out', 'errand-web.jsonl');
writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${out}: ${lines.length} lines`);
