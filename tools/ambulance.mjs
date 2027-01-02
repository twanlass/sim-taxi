/**
 * The ambulance and the hurt skater (game/ambulance.js), start to finish on the city the game ships: somebody goes
 * down, the ambulance gets there, they are wheeled aboard, driven to the hospital, wheeled in, and are back on the deck
 * with a cast. Then again with the taxi driven through the stretcher, and with nobody able to come.
 *
 *   node tools/ambulance.mjs [runs] [--v]
 */
globalThis.location ??= { search: '' };
const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { nativeLayout } = await import('./nativelayout.mjs');
const { createProps } = await import('../src/city/props.js');
const { createTraffic, placeCar, isLaneClosed, setClosedLanes } = await import('../src/sim/traffic.js');
const { createSkaters } = await import('../src/game/skaters.js');
const { createAmbulance } = await import('../src/game/ambulance.js');
const { createTaxiWatch } = await import('../src/game/scatter.js');
const { createHospitalBridge } = await import('../src/city/hospital.js');
const { DIR } = await import('../src/city/grid.js');

const SEED = 296;
const RUNS = +(process.argv[2] ?? 4) || 4;
const V = process.argv.includes('--v');
const DT = 1 / 60;
let bad = 0;
const check = (name, ok, detail = '') => { if (!ok) bad += 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

const layout = nativeLayout(SEED);
const park = createProps(makeRng(SEED + 33), layout).skatepark;
const hospital = createHospitalBridge({ y: 0.15 })?.at;

/** One call, on a run of its own. `meddle(step, world)` may shove things about. */
function play(run, { meddle = null, seconds = 240, clear = true } = {}) {
  for (const s of ['roadwork', 'fire', 'ambulance']) setClosedLanes([], s);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(run + 44), scene, 12, 12);
  const watch = createTaxiWatch();
  const skaters = createSkaters(scene, makeRng(run + 349), park, { deep: true, watch, ramps: true });
  const amb = createAmbulance({ rng: makeRng(run + 617), scene, traffic, skaters, hospital, watch, soon: true });
  const taxi = traffic.taxi;
  // Parked a block off, in sight of the park and out of everybody's way.
  const hold = () => { placeCar(taxi, DIR.PX, 3, 4, 3); taxi.v = 0; taxi.roadblock = Infinity; };
  hold();
  const seen = []; const at = {}; let t = 0; let nan = 0; let jump = 0; let gap = Infinity; let vanMoved = 0; let stood = null;
  const before = amb.crew.map(() => null);
  const w = { traffic, skaters, amb, watch, taxi, hold };
  for (; t < seconds; t += DT) {
    traffic.update(DT);
    watch.update(DT, taxi, 0);
    meddle?.(t, w);
    skaters.update(DT);
    amb.update(DT);
    const { phase, truck } = amb.state;
    if (seen.at(-1) !== phase) { seen.push(phase); at[phase] ??= t; if (V) console.log(run, t.toFixed(1), phase, truck ? `van ${truck.x.toFixed(1)},${truck.z.toFixed(1)}` : '-', `bed ${amb.state.x.toFixed(1)},${amb.state.z.toFixed(1)}`); }
    if (['unload', 'out', 'lift', 'back', 'stow'].includes(phase) && truck) {
      stood ??= { x: truck.x, z: truck.z };
      vanMoved = Math.max(vanMoved, Math.hypot(truck.x - stood.x, truck.z - stood.z));
      for (const c of traffic.cars) if (c !== truck && c.lane === truck.lane && c.state === 'drive') gap = Math.min(gap, Math.abs(c.s - truck.s));
    }
    if (amb.people.visible) amb.crew.forEach((c, n) => {
      if (![c.x, c.y, c.z, c.yaw, amb.state.x, amb.state.z, amb.state.yaw].every(Number.isFinite)) nan += 1;
      if (before[n] && c.root.visible && !c.dodging && !before[n].dodging) {
        const d = Math.hypot(c.x - before[n].x, c.z - before[n].z);
        if (d > jump) { jump = d; if (V && d > 0.3) console.log('  jump', n, phase, d.toFixed(2), 't', amb.state.t.toFixed(2)); }
      }
      before[n] = c.root.visible ? { x: c.x, z: c.z, dodging: c.dodging } : null;
    });
    if (amb.state.delivered && phase === 'waiting') break;
  }
  return { ...w, seen, at, t, nan, jump, gap, vanMoved, clear };
}

const good = ['waiting', 'asked', 'coming', 'unload', 'out', 'lift', 'back', 'stow', 'home', 'arrive', 'inside', 'waiting'];
check('this city has a skatepark, a hospital and a way between them', Boolean(play(1, { seconds: 0.1 }).amb.plan));
const runs = Array.from({ length: RUNS }, (_, k) => play(100 + k * 7));
const whole = runs.filter((r) => r.seen.join() === good.join());
check('a skater goes down, is fetched, and is wheeled into the hospital', whole.length === runs.length,
  runs.map((r) => (whole.includes(r) ? `${(r.at.home - r.at.coming).toFixed(0)}s + ${(r.at.arrive - r.at.home).toFixed(0)}s home` : r.seen.at(-1))).join(', '));
check('nobody jumps about on the way', runs.every((r) => r.nan === 0 && r.jump < 0.3), `furthest in a frame ${Math.max(...runs.map((r) => r.jump)).toFixed(2)}`);
check('the ambulance stays put at the kerb and nothing drives into it', runs.every((r) => r.vanMoved < 0.05 && r.gap > 4), `nearest ${Math.min(...runs.map((r) => r.gap)).toFixed(1)}`);
{
  const r = runs.find((x) => whole.includes(x));
  const { amb, skaters, traffic } = r ?? {};
  const away = skaters?.riders.filter((q) => q.away).length;
  check('it is left parked at the hospital with its street shut, and the other skater has the park', r && amb.state.resting && isLaneClosed(amb.plan.home.lane.id)
    && !isLaneClosed(amb.plan.park.lane.id) && away === 1);
  if (r) {
    // The taxi off at the far end of town, and time passing.
    let dropped = false;
    for (let t = 0; t < 75; t += DT) { traffic.update(DT); skaters.update(DT); dropped ||= skaters.riders.some((q) => !q.away && q.mode !== 'foot'); placeCar(traffic.taxi, DIR.PX, 1, 0, 3); amb.update(DT); }
    const back = skaters.riders.find((q) => q.cast);
    check('the other one rides on alone, and the first is back with a cast', dropped && back && !back.away && back.cast.visible);
  }
}
{
  let hit = false;
  const r = play(100, { meddle: (t, w) => {
    const st = w.amb.state;
    if (st.phase === 'back' && !hit && st.t > 1.5) { hit = true; w.watch.set({ x: st.x - 0.5, z: st.z, yaw: 0, vx: 11, vz: 0 }); }
    else if (hit && st.phase === 'back') w.watch.set({ x: 60, z: 20, yaw: 0 });
  } });
  check('driven into, the stretcher rolls off and the crew catch it up and carry on', r.amb.state.knocked === 1 && r.seen.join() === good.join(), `${r.seen.at(-1)} after ${r.t.toFixed(0)}s`);
}
{
  const r = play(100, { seconds: 90, meddle: (t, w) => { w.traffic.enterGuest = () => null; } });
  check('with no way for the ambulance to come, the skater walks it off', r.seen.includes('coming') && r.seen.at(-1) === 'waiting' && !r.skaters.care.hurt());
}
{
  // Wrecked at the kerb; then the call after it has to go to the park like any other.
  let stood = null;
  const r = play(100, { seconds: 200, meddle: (t, { amb, traffic, skaters }) => {
    const st = amb.state;
    if (st.calls === 1 && st.phase === 'out' && !st.truck.crashed) { st.truck.crashed = true; traffic.retireGuest(st.truck); }
    if (st.calls === 1 && st.phase === 'waiting' && !skaters.care.hurt()) st.cooldown = Math.min(st.cooldown, 3);
    if (st.phase === 'unload') stood = { calls: st.calls, lane: st.truck.lane };
  } });
  check('after a wreck, the next ambulance comes to the park too', stood?.calls === 2 && stood.lane === r.amb.plan.park.lane, `${r.amb.state.calls} calls`);
}
console.log(bad ? `${bad} failed` : 'all good');
process.exit(bad ? 1 : 0);
