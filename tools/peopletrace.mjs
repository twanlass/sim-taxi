/**
 * The park's people, traced for the native port (docs/native.md): game/scatter.js, game/hoopers.js,
 * game/boombox.js, game/skaters.js and game/rink.js (the Snow Day's skaters, on the pond frozen) run
 * from the web's own code under Node, with a scripted taxi that drives through the court, the
 * skatepark and the rink again and again (plain, drifting, crawling,
 * stopping on them, flying over them, vanishing) and stays away in between.
 *
 *   node tools/peopletrace.mjs [--seed 296] [--run 296] [--seconds 180] [--every 6]
 *                              [--out build/people/web.txt] [--scenario build/people/scenario.json]
 *   node tools/peopletrace.mjs --diff web.txt native.txt
 *
 * `--scenario` is what the Swift side (native/RocketRides/tools/peopletrace) reads: the taxi's
 * path step by step, so both run the same one to the bit, and the three groups' node trees in the
 * kit's own format (tools/kit.mjs), so the Swift rig can be bound and posed without a browser.
 *
 * The trace is lines of `step key values...`. `W` is the watch, `H`/`HB`/`D:H` a hooper, its ball
 * and its dodger, `B`/`BN` the boom box and its notes, `S...` a skater and everything it is in the
 * middle of, `R`/`D:R` a skater on the rink and its dodger, `X` a spark burst, and `N` a node of the scene graph: its local position, quaternion,
 * scale and visibility, for every object under the three groups. State is compared to 1e-9 and
 * nodes to 1e-5 (the kit poses in float32).
 */
import './classicpeople.mjs';
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync, readFileSync, mkdirSync, createWriteStream } from 'node:fs';
import { dirname } from 'node:path';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createHoopers } from '../src/game/hoopers.js';
import { createBoombox } from '../src/game/boombox.js';
import { createSkaters } from '../src/game/skaters.js';
import { createRink } from '../src/game/rink.js';
import { createTaxiWatch } from '../src/game/scatter.js';
import { buildProps } from './peoplestate.mjs';
import { SKATE_TOP_Y } from '../src/city/skatepark.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  process.exit(diff(process.argv[i + 1], process.argv[i + 2]));
}

const seed = Number(arg('seed', NATIVE_CITY));
const run = Number(arg('run', NATIVE_CITY));
const seconds = Number(arg('seconds', '180'));
const every = Number(arg('every', '6'));
const out = arg('out', 'native/RocketRides/build/people/web.txt');
const scenarioPath = arg('scenario', 'native/RocketRides/build/people/scenario.json');
const DT = 1 / 60;
const steps = Math.round(seconds * 60);

const { props } = buildProps(seed);
const { court } = props;
const park = props.skatepark;

// --- The taxi's script ----------------------------------------------------------------------------
// One entry a step: [x, z, yaw, height], or null for no taxi. It is planned a pass at a time
// while the systems run, so each pass can be aimed at where a figure is standing right now (a
// player on the court, a rider's line across the park's flat), and recorded, so the other side
// replays it to the bit. A pass comes from a random heading at one of the game's speeds, plain or
// sliding 40 degrees off its heading or 5 units up in the air; now and then it parks on them,
// starts too close to run from, lands on them from nowhere, or goes missing half way. Between passes it sits a long way off.
const scriptRng = makeRng(run + 9001);
const path = [];
const queue = [];
const AWAY = { x: 95, z: 95 };
let at = { ...AWAY };
let yaw = 0;
let pass = 0;
const entry = (height) => [at.x, at.z, yaw, height];
const hold = (n, height = 0) => { for (let k = 0; k < n; k++) queue.push(entry(height)); };
const gone = (n) => { for (let k = 0; k < n; k++) queue.push(null); };
const drive = (to, speed, { slip = 0, height = 0 } = {}) => {
  const dx = to.x - at.x;
  const dz = to.z - at.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) return;
  yaw = Math.atan2(-dz, dx) + slip;
  const n = Math.max(1, Math.ceil(len / (speed * DT)));
  const from = { ...at };
  for (let k = 1; k <= n; k++) {
    at = { x: from.x + dx * (k / n), z: from.z + dz * (k / n) };
    queue.push(entry(height));
  }
};
/** Plans the next pass from the systems as they stand. */
function plan() {
  const rng = scriptRng;
  pass += 1;
  // Every third pass is at the rink: a skater where they are, on the ice or off it dodging.
  if (rink.skaters.length && pass % 3 === 0) {
    const sk = rng.pick(rink.skaters);
    approach({ x: sk.holder.position.x + rng.range(-0.4, 0.4), z: sk.holder.position.z + rng.range(-0.4, 0.4) });
    return;
  }
  const onCourt = court && hoopers.players.length && (!park || pass % 2 === 1);
  const place = onCourt ? court : park;
  if (!place) { hold(600); return; }
  let target;
  if (onCourt) {
    const p = rng.pick(hoopers.players);
    target = court.toWorld(p.u + rng.range(-0.5, 0.5), p.v + rng.range(-0.5, 0.5));
  } else {
    const r = rng.pick(skaters.riders);
    // A rider on the flat is somewhere along their lane; one on foot down there is where they are.
    const low = r.mode === 'foot' && Math.abs(r.foot.pos.y - SKATE_TOP_Y) < 0.15;
    target = low
      ? { x: r.foot.pos.x + rng.range(-0.4, 0.4), z: r.foot.pos.z + rng.range(-0.4, 0.4) }
      : park.toWorld(rng.range(-2.4, 2.4), r.v + rng.range(-0.4, 0.4));
  }
  approach(target);
}
/** One pass at `target`, of a kind the script draws. */
function approach(target) {
  const rng = scriptRng;
  const head = rng.range(0, Math.PI * 2);
  const speed = rng.pick([3, 6, 9, 9, 14, 18, 22]);
  const kind = rng.pick(['plain', 'plain', 'plain', 'drift', 'drift', 'air', 'park', 'gone', 'pounce', 'pounce', 'drop']);
  // A pounce starts too close to run from, and a drop lands on top of them out of nowhere.
  const reach = kind === 'pounce' ? rng.range(2.5, 4.5) : rng.range(7, 12);
  const a = { x: target.x - Math.cos(head) * reach, z: target.z - Math.sin(head) * reach };
  const b = { x: target.x + Math.cos(head) * reach, z: target.z + Math.sin(head) * reach };
  // Jump to the start of the run-up: a teleport, which the watch must not read as a speed.
  at = a;
  hold(2);
  if (kind === 'drop') {
    at = target;
    yaw = head;
    hold(rng.int(20, 90));
    drive(b, Math.min(speed, 9));
  } else if (kind === 'park') {
    drive(target, speed);
    hold(rng.int(60, 300));
    drive(b, Math.min(speed, 9));
  } else if (kind === 'gone') {
    drive(target, speed);
    gone(rng.int(30, 120));
    at = target;
    drive(b, speed);
  } else {
    drive(b, speed, { slip: kind === 'drift' ? (rng.chance(0.5) ? 0.7 : -0.7) : 0, height: kind === 'air' ? 5 : 0 });
  }
  at = { ...AWAY };
  hold(rng.int(60, 600));
}
/** The taxi this step. */
function nextTaxi() {
  if (!queue.length) plan();
  const t = queue.shift();
  path.push(t);
  return t;
}
hold(240);

// --- The systems, built as main.js builds them (L1276-1304) ----------------------------------------
const scene = new THREE.Scene();
const bursts = [];
const sparks = { burst: (...a) => bursts.push(a) };
const watch = createTaxiWatch();
const hoopers = createHoopers(scene, makeRng(run + 313), court, { watch });
const boombox = createBoombox(scene, makeRng(run + 317), props.boombox);
const skaters = createSkaters(scene, makeRng(run + 349), park, { stiff: false, push: true, deep: true, sparks, watch });
// main.js L1282 on a Snow Day: the rink-shaped pond frozen, people skating on it.
// The app still has the lanes (docs/native.md, the rink's free skaters, not ported).
const rink = createRink(scene, makeRng(run + 353), props.pond, { watch, classic: true });
const groups = [hoopers.group, boombox.group, skaters.group, rink.group].filter((g) => g.parent);

// The node trees, as tools/rrsc.mjs writes the kit's (`dumpInPage`, `tree`).
function tree() {
  const nodes = [];
  const index = new Map();
  for (const g of groups) {
    g.traverse((o) => {
      index.set(o, nodes.length);
      nodes.push({
        name: o.name || '', type: o.type, parent: o === g ? -1 : index.get(o.parent),
        position: o.position.toArray(), quaternion: o.quaternion.toArray(), scale: o.scale.toArray(),
        visible: o.visible, renderOrder: o.renderOrder ?? 0, draw: null, baked: false,
      });
    });
  }
  return nodes;
}
mkdirSync(dirname(scenarioPath), { recursive: true });
const nodes = tree();

// --- The trace ------------------------------------------------------------------------------------
mkdirSync(dirname(out), { recursive: true });
const stream = createWriteStream(out);
let lines = 0;
const f = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v));
const emit = (step, key, ...values) => { stream.write(`${step} ${key} ${values.map(f).join(' ')}\n`); lines += 1; };
const vec = (v) => (v ? [v.x, v.y, v.z] : [null, null, null]);

function nodePath(o, g) {
  const parts = [];
  for (let p = o; p; p = p.parent) {
    parts.push(p.name || `#${p.parent ? p.parent.children.indexOf(p) : 0}`);
    if (p === g) break;
  }
  return parts.reverse().join('/');
}
function traceNodes(step) {
  for (const g of groups) {
    const walk = (o) => {
      if (o.isSkinnedMesh || o.name === 'boombox-note-protos') return;
      emit(step, 'N', nodePath(o, g), ...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray(), o.visible);
      for (const c of o.children) walk(c);
    };
    walk(g);
  }
}
function traceDodger(step, key, dodge) {
  const d = dodge?.state;
  if (!d) { emit(step, key, null); return; }
  emit(step, key, d.phase, d.t, d.x, d.z, d.yaw, d.tx, d.tz, d.fromX, d.fromZ, d.dirX, d.dirZ, d.len, d.dur,
    d.clearFor, d.cadence, d.lookYaw, d.shock);
}
const noteLook = (mesh) => {
  const protos = boombox.group.children.find((c) => c.name === 'boombox-note-protos');
  const p = protos.children.find((c) => c.geometry === mesh.geometry && c.material === mesh.material);
  return [/pair/.test(p.name) ? 1 : 0, /-b$/.test(p.name) ? 1 : 0];
};
const xv = (s) => (s ? [s.x, s.v] : [null, null]);

function traceStyle(i, r) {
  const st = r.style;
  const T = st.T;
  emit(0, `SY${i}`, T.crouch, T.load, T.unload, T.deep, T.pop, T.spread, T.wide, T.bow, T.hinge, T.elbow,
    st.pop, st.passes[0], st.passes[1], st.likes.air, st.likes.flip, st.likes.air360, st.likes.coping, st.likes.rock,
    st.likes.deck180, st.likes.kickflip, st.likes.manual, st.likes.grind, st.bail, st.phase);
}
function traceSkater(step, i, r) {
  const riders = skaters.riders;
  emit(step, `S${i}`, r.mode, r.lane.feature, r.v, r.u, r.s, r.E, r.psi, r.end, r.lastEnd, r.mid, r.midDone, r.passes, r.t, r.dir,
    r.peak, r.sep ?? 0, r.grab, r.tuck, r.pushW, r.pushNext, r.go, r.waitedSince, r.cheer, r.sparkIn, r.bailNext,
    Boolean(r.dodging), r.tiltLead, r.flip, r.shuv, r.slide, r.lastHull, r.dodgeFrom ? r.dodgeFrom.phase : null);
  emit(step, `SS${i}`, ...xv(r.pitch), ...xv(r.pOff), ...xv(r.yaw), ...xv(r.tilt), ...xv(r.crouch), ...xv(r.lean),
    ...xv(r.twist), ...xv(r.swing), ...xv(r.spread));
  const c = r.carve;
  emit(step, `SC${i}`, ...(c ? [c.from, c.to, c.done, c.len] : [null]));
  emit(step, `SP${i}`, ...(r.spot ? [r.spot.side, r.spot.v] : [null]));
  const st = r.stall;
  emit(step, `ST${i}`, ...(st ? [st.kind, st.side, st.t, st.turn, st.up, st.hold, st.back, st.reach, st.planned,
    Boolean(st.turned), Boolean(st.asked), st.wait ?? 0, ...(st.spot ? [st.spot.side, st.spot.v] : [null, null]),
    st.waitFor ? riders.indexOf(st.waitFor) : null] : [null]));
  const a = r.air;
  emit(step, `SA${i}`, ...(a ? [a.kind, a.side, a.vy, a.T, a.t, a.y0, a.psi0, a.by] : [null]));
  const h = r.hop;
  emit(step, `SH${i}`, ...(h ? [h.u0, h.u1, h.y0, h.y1, h.vy, h.T, h.t, h.then, h.trick, h.slideBy, h.slideFrom ?? 0] : [null]));
  emit(step, `SG${i}`, ...(r.grind ? [r.grind.y] : [null]));
  const k = r.coping;
  emit(step, `SK${i}`, ...(k ? [k.side, k.t, k.phase, k.lane.feature, k.from, k.to, k.speed, k.y0, k.y, k.psi0, k.turn, k.offTurn, k.psiG] : [null]));
  const sp = r.spin;
  emit(step, `SN${i}`, ...(sp ? [sp.from, sp.by, sp.t, sp.T, sp.lift, sp.lead ?? 0] : [null]));
  const p = r.push;
  emit(step, `SU${i}`, ...(p ? [p.phase, p.E1, p.base, p.dE, p.n, p.kick, p.t, p.plantU, ...vec(p.foot), p.deck, p.w,
    Boolean(p.out), ...vec(p.planted), ...vec(p.from), p.deck0 ?? 0, p.w0 ?? 0] : [null]));
  const ft = r.foot;
  emit(step, `SF${i}`, ...(ft ? [ft.phase, ft.t, ...vec(ft.pos), ft.yaw, ft.faceYaw ?? 0, ft.look ?? 0, ft.board, ft.side,
    ft.loose, ft.cadence, ...vec(ft.target), ft.after, ...vec(ft.from), ...vec(ft.to), ft.yaw0 ?? 0, ft.fromYaw ?? 0,
    ft.dirU ?? 0, ft.run ?? 0, Boolean(ft.toGround)] : [null]));
  traceDodger(step, `D:S${i}`, r.dodge);
}

function trace(step) {
  emit(step, 'W', watch.live, watch.x, watch.z, watch.vx, watch.vz, watch.speed, watch.fx, watch.fz, watch.y,
    watch.guarded, watch.dives, watch.runs, watch.lastGuard);
  hoopers.players.forEach((p, i) => {
    emit(step, `H${i}`, p.u, p.v, p.yaw, p.state, p.t, p.bounce, p.cadence, p.target.u, p.target.v, p.settle,
      Boolean(p.moving), Boolean(p.dodging));
    const b = p.ball;
    emit(step, `HB${i}`, b.mode, b.u, b.v, b.y, b.vu, b.vv, b.vy, b.t);
    traceDodger(step, `D:H${i}`, p.dodge);
  });
  (boombox.notes ?? []).forEach((n, i) => emit(step, `BN${i}`, n.age, n.x, n.y, n.z, n.phase, n.tilt, ...noteLook(n.mesh)));
  (skaters.riders ?? []).forEach((r, i) => traceSkater(step, i, r));
  rink.skaters.forEach((sk, i) => {
    emit(step, `R${i}`, sk.s, sk.speed, sk.phase, sk.lean, ...sk.holder.position.toArray(), sk.holder.rotation.y);
    traceDodger(step, `D:R${i}`, sk.dodge);
  });
  traceNodes(step);
}

(skaters.riders ?? []).forEach((r, i) => traceStyle(i, r));
emit(0, 'COUNT', hoopers.players.length, (boombox.notes ?? []).length, (skaters.riders ?? []).length, rink.skaters.length);
trace(0);
for (let n = 1; n <= steps; n++) {
  const t = nextTaxi();
  // main.js L9419-9425, in order.
  watch.update(DT, t ? { x: t[0], z: t[1], yaw: t[2] } : null, t ? t[3] : 0);
  hoopers.update(DT);
  rink.update(DT);
  boombox.update(DT);
  skaters.update(DT);
  for (const b of bursts) emit(n, 'X', b[0], b[1], b[2], b[3], b[4], b[5], b[6].reach, b[6].lift, b[6].floor);
  bursts.length = 0;
  if (n % every === 0) trace(n);
}
await new Promise((resolve) => stream.end(resolve));
writeFileSync(scenarioPath, JSON.stringify({ seed, run, steps, every, dt: DT, path, nodes }));
console.log(`${out}: ${steps} steps, ${lines} lines · watch: ${watch.runs} runs, ${watch.dives} dives, ${watch.guarded} guarded · ` +
  `${hoopers.players.length} hoopers, ${(skaters.riders ?? []).length} skaters, ${rink.skaters.length} on the rink`);

// --- The diff -------------------------------------------------------------------------------------
function diff(aPath, bPath) {
  const a = readFileSync(aPath, 'utf8').split('\n');
  const b = readFileSync(bPath, 'utf8').split('\n');
  const num = (s) => (s === 'Infinity' || s === 'inf' ? Infinity : s === '-Infinity' || s === '-inf' ? -Infinity : Number(s));
  const isNum = (s) => s !== '' && s !== 'null' && s !== 'true' && s !== 'false' && !Number.isNaN(num(s));
  let worstState = 0;
  let worstNode = 0;
  let worstStateAt = '';
  let worstNodeAt = '';
  let bad = 0;
  const count = {};
  if (a.length !== b.length) { console.log(`line counts differ: ${a.length} vs ${b.length}`); bad += 1; }
  for (let i = 0; i < Math.min(a.length, b.length) && bad < 12; i++) {
    if (a[i] === b[i]) { const k = a[i].split(' ')[1]; if (k) count[k[0]] = (count[k[0]] ?? 0) + 1; continue; }
    const x = a[i].split(' ');
    const y = b[i].split(' ');
    if (x[0] !== y[0] || x[1] !== y[1] || x.length !== y.length) {
      console.log(`line ${i + 1}: shape differs\n  ${a[i].slice(0, 300)}\n  ${b[i].slice(0, 300)}`);
      bad += 1;
      continue;
    }
    count[x[1][0]] = (count[x[1][0]] ?? 0) + 1;
    const node = x[1] === 'N';
    // A quaternion and its negative are one rotation (a re-parented node comes back out of a matrix).
    let flip = 1;
    if (node) {
      let dot = 0;
      for (let k = 6; k < 10; k++) dot += num(x[k]) * num(y[k]);
      if (dot < 0) flip = -1;
    }
    for (let k = 2; k < x.length; k++) {
      if (x[k] === y[k]) continue;
      if (!isNum(x[k]) || !isNum(y[k])) {
        console.log(`line ${i + 1} (${x[0]} ${x[1]}${node ? ` ${x[2]}` : ''}) field ${k - 2}: ${x[k]} vs ${y[k]}`);
        bad += 1;
        break;
      }
      const q = node && k >= 6 && k < 10 ? flip : 1;
      const d = Math.abs(num(x[k]) - q * num(y[k]));
      const tol = node ? 1e-5 : 1e-9;
      if (node) { if (d > worstNode) { worstNode = d; worstNodeAt = `step ${x[0]} ${x[2]} field ${k - 3}`; } }
      else if (d > worstState) { worstState = d; worstStateAt = `step ${x[0]} ${x[1]} field ${k - 2}`; }
      if (!(d <= tol)) {
        console.log(`line ${i + 1} (${x[0]} ${x[1]}${node ? ` ${x[2]}` : ''}) field ${k - 2}: ${x[k]} vs ${y[k]} (${d.toExponential(2)})`);
        bad += 1;
        break;
      }
    }
  }
  console.log(`${Math.min(a.length, b.length) - 1} lines (${Object.entries(count).map(([k, v]) => `${k}:${v}`).join(' ')})`);
  console.log(`state: max diff ${worstState.toExponential(2)}${worstStateAt ? ` at ${worstStateAt}` : ''}`);
  console.log(`nodes: max diff ${worstNode.toExponential(2)}${worstNodeAt ? ` at ${worstNodeAt}` : ''}`);
  console.log(bad ? 'DIFFERENT' : 'same: state within 1e-9, nodes within 1e-5');
  return bad ? 1 : 0;
}
