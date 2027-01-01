/**
 * The moving world (the drawbridge, the boats and their wake, the L train) as a seeded trace the
 * native port diffs against (docs/native.md, slice 5). The same idea as tools/trace.mjs, one layer up.
 *
 *   node tools/worldtrace.mjs [--seed 296] [--run 296] [--seconds 600] [--every 20] [--out world-web.jsonl]
 *   node tools/worldtrace.mjs --diff world-web.jsonl world-native.jsonl
 *
 * The city is `createLayout(makeRng(seed))`; the run's own streams take main.js's offsets: traffic
 * `run + 44`, the drawbridge `seed + 66`, the boats `run + 401`, the train `run + 421`. Each step is
 * 1/60 in main.js's order: traffic, the train (update, setFadePoints, setBeams), the boats, the
 * bridge. Line 0 is a header (what each module derived from the city); every `every` steps one line
 * holds each system's state and the WORLD matrix three gives every mesh the module poses.
 * `native/RocketRides/tools/worldtrace` writes the same from the Swift port and the posed kit.
 *
 * What the run scripts, so the branches a quiet river never reaches are in the trace (the Swift
 * tool does the same, by the same rules):
 *   - step 600: `drawbridge.request()` with no boat asking, which is the ⚙️ panel's lift and the only
 *     way to the `up` phase's HOLD_SECONDS timeout;
 *   - once per lift, a second into `lifting`: `stunt.knock(laneIds[cycle % 2])`, the taxi through an arm;
 *   - every sample: `stunt.gate` for a boosting and a coasting car, and `hingeFor` both lanes;
 *   - the train's fade points are the first six cars (and a null), its beam level a sine past both clamps;
 *   - the street props stand where Data/world.json says (`node tools/worldstate.mjs` first: the plan
 *     needs the built city, so it is the browser's, read back off the kit), and a scripted taxi
 *     (`taxiAt`, a 150 s loop) drives into each: free driving, a rails pass on the pavement, too slow,
 *     crashed, then parked beside one so it cannot grow back, then gone, then no taxi at all.
 *
 * `--diff`: numbers under a key named `m` (matrices, float32 on the native side) to 1e-5, every
 * other number to 1e-9, strings and booleans exactly.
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
  const worst = { state: 0, matrix: 0 };
  const where = { state: null, matrix: null };
  const bySystem = {};
  let first = null;
  let exact = true;
  const fail = (path, p, q, line) => { exact = false; first ??= { line, frame: a[line].frame, path, web: p, native: q }; };
  const walk = (p, q, path, line, inM) => {
    if (typeof p === 'number' && typeof q === 'number') {
      const d = Math.abs(p - q);
      const kind = inM ? 'matrix' : 'state';
      const sys = `${path.split(/[.[]/)[0]}:${kind}`;
      if (!(d <= (bySystem[sys] ?? 0))) bySystem[sys] = d;
      if (!(d <= worst[kind])) { worst[kind] = d; where[kind] = { frame: a[line].frame, path, web: p, native: q }; }
      if (!(d <= (inM ? 1e-5 : 1e-9))) first ??= { line, frame: a[line].frame, path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) fail(path, p, q, line);
      return;
    }
    if (Array.isArray(p) !== Array.isArray(q)) { fail(path, 'array?', 'array?', line); return; }
    if (Array.isArray(p)) {
      if (p.length !== q.length) { fail(`${path}.length`, p.length, q.length, line); return; }
      for (let k = 0; k < p.length; k++) walk(p[k], q[k], `${path}[${k}]`, line, inM);
      return;
    }
    const keys = new Set([...Object.keys(p), ...Object.keys(q)]);
    for (const k of keys) {
      if (!(k in p) || !(k in q)) { fail(`${path}.${k}`, k in p ? 'present' : 'missing', k in q ? 'present' : 'missing', line); continue; }
      walk(p[k], q[k], path ? `${path}.${k}` : k, line, inM || k === 'm');
    }
  };
  if (a.length !== b.length) fail('lines', a.length, b.length, 0);
  for (let line = 0; line < Math.min(a.length, b.length); line++) walk(a[line], b[line], '', line, false);
  console.log(JSON.stringify({ lines: [a.length, b.length], worst, where, bySystem, sameShape: exact, firstDivergence: first }, null, 1));
  process.exit(first ? 1 : 0);
}

const THREE = await import('three');
const { makeRng } = await import('../src/util/rng.js');
const { nativeLayout } = await import('./nativelayout.mjs');
const grid = await import('../src/city/grid.js');
const river = await import('../src/city/river.js');
const { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, setBridgeStunt } = await import('../src/sim/traffic.js');
const { createDrawbridge } = await import('../src/game/drawbridge.js');
const { createBoats } = await import('../src/game/boats.js');
const { createLTrain } = await import('../src/game/ltrain.js');
const { createStreetProps, planSquareProps } = await import('../src/game/streetprops.js');
const { pondDist } = await import('../src/city/pond.js');
const { bankFloor } = await import('../src/city/riverwalk.js');
const { createHydrants } = await import('../src/game/hydrants.js');
const { cityNetwork } = await import('../src/city/roadnet.js');

const seed = Number(arg('seed', NATIVE_CITY));
const run = Number(arg('run', String(seed)));
const seconds = Number(arg('seconds', '600'));
const every = Number(arg('every', '20'));
const out = arg('out', 'world-web.jsonl');
/** The wake's 256 instances are a lot of numbers: all of them every `wakeEvery` samples, a sum on the rest. */
const wakeEvery = Number(arg('wake-every', '15'));

const layout = nativeLayout(seed);
const scene = new THREE.Scene();
const traffic = createTraffic(makeRng(run + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const events = [];
const drawbridge = createDrawbridge(scene, makeRng(seed + 66), {
  stunt: true,
  onLand: (feet) => events.push({ kind: 'land', feet }),
  replan: () => events.push({ kind: 'replan' }),
});
setBridgeStunt(drawbridge.stunt);
const boats = createBoats(scene, makeRng(run + 401), drawbridge);
const sparks = { burst: (x, y, z, yaw, count, speed, o) => events.push({ kind: 'sparks', x, y, z, yaw, count, speed, ...o }) };
const ltrain = createLTrain(scene, makeRng(run + 421), { sparks, lights: true, intro: false });

const baked = JSON.parse(readFileSync(arg('world', 'native/RocketRides/Data/world.json'), 'utf8'));
/** The ground a riverwalk prop or a park's bench was told of (city/riverwalk.js, `planParkBenches`). */
const floorOf = ({ park: b, pond }) => (x, z) => {
  if (!b) { const y = bankFloor(x, z) ?? 0; return y < 0 ? y - 0.6 : y; }
  if (pond && pondDist({ shape: 'rink', ...pond }, x, z) < 0) return -0.6;
  return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? 0.35 + 0.01 : 0;
};
// In the plan's own order, which is the kit's: the kerb's, the square's, the riverwalk's and the parks', and what a hand put down.
const square = planSquareProps(layout);
const streetProps = createStreetProps(scene, baked.streetProps.plan.map((p) => {
  if (p.lane) return { ...p, lane: cityNetwork().lanes.find((l) => l.id === p.lane), block: { type: p.type, bounds: p.bounds } };
  if (p.floor) return { ...p, paved: true, floor: floorOf(p.floor) };
  return { ...p, paved: square[0].paved };
}), {
  rng: makeRng(run + 212),
  dust: { burst: (x, z, yaw, count, power) => events.push({ kind: 'dust', x, z, yaw, count, power }) },
});
streetProps.onLand((e) => events.push({ kind: 'propland', prop: e.kind, x: e.x, y: e.y, z: e.z, yaw: e.yaw, k: e.k, first: e.first }));
streetProps.onSmash((e) => events.push({ kind: 'smash', prop: e.kind, x: e.x, z: e.z }));
const hydrants = createHydrants(scene, baked.hydrants, { rng: makeRng(run + 829) });
hydrants.onSmash((e) => events.push({ kind: 'hydrant', x: e.x, z: e.z, v: e.v }));
const onBlock = (x, z) => layout.some((b) => b.type !== 'river' && b.bounds && x > b.bounds.x0 && x < b.bounds.x1 && z > b.bounds.z0 && z < b.bounds.z1);
const hydrantGround = (x, z) => bankFloor(x, z) ?? (onBlock(x, z) ? 0.35 + 0.01 : 0.04);
/** The scripted taxi: what game/streetprops.js reads off `traffic.taxi`, on a 265 s loop. */
function taxiAt(frame) {
  const P = streetProps.props;
  const t = (frame % 15900) / 60;
  const base = { free: true, crashed: false, staged: false, passOffset: 0 };
  // Through prop `p` at `t0 + 3`, heading `yaw` at `v`, `dx` off its line.
  const pass = (p, t0, v, yaw, dx, o = {}) => ({
    ...base, x: p.x + dx + Math.cos(yaw) * v * (t - t0 - 3), z: p.z - Math.sin(yaw) * v * (t - t0 - 3), yaw, v, ...o,
  });
  const away = { ...base, x: 1000, z: 1000, yaw: 0, v: 0 };
  if (t < 10) return pass(P[0], 0, 12, -Math.PI / 2, 0.4);
  if (t < 20) return pass(P[1], 10, 9, -Math.PI / 2 + 0.2, 0.3, { free: false, passOffset: -1 });
  if (t < 25) return pass(P[2], 20, 0.5, -Math.PI / 2, 0.2);
  if (t < 30) return pass(P[2], 25, 12, -Math.PI / 2, 0.2, { crashed: true });
  if (t < 40) return pass(P[2], 30, 12, -Math.PI / 2 - 0.3, 0.2);
  if (t < 85) return away;
  if (t < 90) return pass(P[0], 85, 12, -Math.PI / 2, -0.3);
  if (t < 140) return { ...base, x: P[0].x + 5, z: P[0].z + 5, yaw: 0, v: 0 };
  if (t < 145) return away;
  // Then across the square by the V: a table and what is round it, the board, a newspaper box.
  const on = (kind) => P.find((p) => p.kind === kind);
  if (t < 155) return pass(on('cafe'), 145, 11, 0.6, 0.2);
  if (t < 165) return pass(on('sandwich'), 155, 8, 2.4, -0.2);
  if (t < 175) return pass(on('newsbox'), 165, 14, -2.2, 0.1);
  if (t < 180) return away;
  // A bench by the railing, over its back and stopped there; a park's; a post box on the bank.
  const benches = P.filter((p) => p.kind === 'bench');
  if (t < 190) return pass(benches[1], 180, 13, 1.2, 0.1);
  if (t < 200) return pass(benches[benches.length - 3], 190, 12, 0.4, -0.2);
  if (t < 210) return pass(P.filter((p) => p.kind === 'mailbox')[3], 200, 12, 0.1, 0.1);
  if (t < 215) return away;
  // And three hydrants: one on a street, one on each bank, the last sat on while it gushes.
  const H = hydrants.list;
  if (t < 225) return pass(H[3], 215, 15, -Math.PI / 2, 0.3);
  if (t < 235) return pass(H[H.length - 2], 225, 9, 0.2, 0.2);
  if (t < 240) return { ...away, x: H[H.length - 1].x - 0.4, z: H[H.length - 1].z + 0.3, yaw: 0.3, v: t < 236 ? 2 : 0 };
  if (t < 262) return away;
  return null;
}

const world = (o) => Array.from(o.matrixWorld.elements);
/** Visible, and so is everything above it: what the kit calls `shown`. */
const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
const node = (o) => ({ m: world(o), shown: shown(o) });
const num = (v) => (Number.isFinite(v) ? v : (v > 0 ? 1e308 : -1e308));

const header = {
  seed,
  run,
  river: {
    drawLine: river.drawbridgeLine(),
    span: river.bridgeSpan(river.drawbridgeLine()),
    edges: river.waterEdges(),
    spans: river.bridgeLines().map(river.bridgeSpan).map((s) => [s.cx - s.outer, s.cx + s.outer]),
    coast: [grid.coastWest(), grid.coastEast(), grid.coastNorth(), grid.coastSouth()],
    medianRuns: grid.medianRuns().map((r) => ({ axis: r.axis, line: r.line, k: r.k, from: r.from, to: r.to })),
  },
  bridge: {
    laneIds: drawbridge.laneIds,
    arms: drawbridge.arms,
    leafLen: drawbridge.stunt.leafLen,
    window: drawbridge.stunt.window,
  },
  ltrain: {
    plan: {
      route: ltrain.plan.route, line: ltrain.plan.line, x: ltrain.plan.x, z: ltrain.plan.z, focus: ltrain.plan.focus,
      introMid: ltrain.plan.introMid, from: ltrain.plan.from, to: ltrain.plan.to, columns: ltrain.plan.columns,
      laneOff: ltrain.plan.laneOff, segs: ltrain.plan.segs,
    },
    runTime: ltrain.runTime,
    // The path's own queries, at points on and off the line.
    probe: [[-30, 40], [0, 0], [-11, -90], [20, 7.5]].map(([x, z]) => {
      const n = ltrain.plan.nearest(x, z);
      return { a: n.a, d: n.d, yaw: ltrain.plan.yaw(n.a), w: ltrain.plan.world(n.a, 0.7) };
    }),
  },
};

const lamp = (l) => ({ ...node(l), color: l.material.color.toArray() });
function sample(frame, full) {
  scene.updateMatrixWorld(true);
  const b = drawbridge;
  const stunt = b.stunt;
  const wakeM = boats.wake.mesh.instanceMatrix.array;
  const alphas = boats.wake.mesh.geometry.attributes.aAlpha.array;
  let wakeSum = 0;
  for (let k = 0; k < wakeM.length; k++) wakeSum += Math.abs(wakeM[k]);
  let alphaSum = 0;
  for (let k = 0; k < alphas.length; k++) alphaSum += alphas[k];
  const beams = [];
  ltrain.lamps.traverse((o) => { if (o.name === 'ltrainBeam') beams.push(o); });
  const [headEnd, tailEnd] = ltrain.lamps.children;
  const em = ltrain.emitter();
  const sub = ltrain.subject();
  return {
    frame,
    events: events.splice(0),
    cars: traffic.cars.map((c) => ({ at: c.state === 'turn' ? c.turn.id : c.lane.id, s: c.s, v: c.v, x: c.x, z: c.z })),
    bridge: {
      phase: b.state.phase, t: b.state.t, lift: b.state.lift, barrier: b.state.barrier, requested: b.state.requested,
      flash: b.state.flash, cycle: b.state.cycle, knocked: b.state.knocked,
      closed: b.closed, barred: b.barred, angle: stunt.angle(),
      gate: [stunt.gate({ boost: true }), stunt.gate({ boost: false })],
      hinge: b.laneIds.map((id) => stunt.hingeFor(id)),
      leaves: b.leaves.map(node),
      arms: b.group.children.filter((o) => o.name === 'drawbridge-gate').map(node),
      lamps: b.lamps.map(lamp),
    },
    boats: {
      state: boats.state,
      list: boats.boats.map((o) => ({
        kind: o.kind, load: o.load, dir: o.dir, x: o.x, z: o.z, asked: o.asked, len: o.len, beam: o.beam,
        carry: o.foam?.carry ?? 0, count: o.foam?.count ?? 0,
        perches: (o.mesh.geometry.userData.perches ?? []).length,
        perchSum: (o.mesh.geometry.userData.perches ?? []).reduce((s, p) => s + p.x + 2 * p.y + 3 * p.z, 0), opacity: o.mesh.material.opacity, ...node(o.mesh),
      })),
      wake: {
        laid: boats.wake.laid(), live: boats.wake.live(), sum: { m: wakeSum }, alpha: { m: alphaSum },
        ...(full ? { all: { m: Array.from(wakeM) }, alphas: { m: Array.from(alphas) } } : {}),
      },
    },
    props: {
      list: streetProps.props.map((p) => ({
        kind: p.kind, state: p.state, t: p.t, hit: p.hit ? [p.hit.fx, p.hit.fz, p.hit.tx, p.hit.tz, p.hit.slide] : null,
        holder: node(p.holder), body: node(p.body),
      })),
      pools: streetProps.group.children.filter((o) => o.isInstancedMesh)
        .map((o) => ({ count: o.count, m: Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)) })),
    },
    hydrants: {
      list: hydrants.list.map((h) => ({ state: h.state, t: h.t, body: node(h.body) })),
      drops: hydrants.drops.instanceMatrix.array.reduce((a, v) => a + Math.abs(v), 0),
      alpha: hydrants.drops.geometry.attributes.aAlpha.array.reduce((a, v) => a + v, 0),
      tint: hydrants.drops.instanceColor.array.reduce((a, v) => a + v, 0),
      wet: hydrants.group.children.filter((o) => o.name === 'hydrant-wet').map((o) => (o.visible
        ? { ...node(o), paint: o.geometry.attributes.color.array.reduce((a, v) => a + v, 0) } : null)),
    },
    ltrain: {
      phase: ltrain.state.phase, dir: ltrain.state.dir, x: ltrain.state.x, t: ltrain.state.t, speed: ltrain.state.speed,
      wait: ltrain.state.wait, runs: ltrain.state.runs,
      emitter: em ? { x: em.x, y: em.y, z: em.z, level: em.level } : null,
      subject: sub, islandLeft: ltrain.islandLeft(),
      beam: beams[0].material.uniforms.uStrength.value,
      fade: ltrain.fadeSlots().map((v) => [v.x, v.y, v.z]),
      group: node(ltrain.group), body: node(ltrain.body), lamps: node(ltrain.lamps),
      cars: ltrain.cars.map(node), headEnd: node(headEnd), tailEnd: node(tailEnd),
      heads: node(headEnd.children[0]), tails: node(tailEnd.children[0]), beams: beams.map(node),
    },
  };
}

const lines = [JSON.stringify(header)];
const frames = Math.round(seconds * 60);
let knockedCycle = 0;
for (let frame = 0; frame <= frames; frame++) {
  if (frame % every === 0) {
    lines.push(JSON.stringify(sample(frame, (frame / every) % wakeEvery === 0), (k, v) => (typeof v === 'number' ? num(v) : v)));
  }
  const dt = 1 / 60;
  const car = taxiAt(frame);
  streetProps.update(dt, car);
  traffic.update(dt);
  if (frame % 15900 === 15840) hydrants.restore();
  hydrants.update(dt, car, hydrantGround, 0.5 + 0.5 * Math.sin(frame * 0.001));
  ltrain.update(dt);
  ltrain.setFadePoints([...traffic.cars.slice(0, 3), null, ...traffic.cars.slice(3, 6)]
    .map((c, k) => (c ? { x: c.x, z: c.z, strength: k % 2 ? 0.5 : undefined } : null)));
  ltrain.setBeams(0.5 + 0.6 * Math.sin(frame * 0.013));
  if (frame === 600) drawbridge.request();
  boats.update(dt);
  drawbridge.update(dt, traffic.cars);
  const st = drawbridge.state;
  if (st.phase === 'lifting' && st.t >= 1 && knockedCycle !== st.cycle) {
    knockedCycle = st.cycle;
    drawbridge.stunt.knock(drawbridge.laneIds[st.cycle % 2]);
  }
}
writeFileSync(out, `${lines.join('\n')}\n`);
const phases = lines.slice(1).map((l) => JSON.parse(l));
console.log(`${out}: ${lines.length - 1} samples over ${seconds}s; bridge cycles ${drawbridge.state.cycle}, `
  + `boats launched ${boats.state.tugs} tugs + ${boats.state.barges} barges, train runs ${ltrain.state.runs}, `
  + `most boats at once ${Math.max(...phases.map((p) => p.boats.list.length))}`);
