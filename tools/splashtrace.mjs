/**
 * The startup screen's drop traced for the native port (docs/native.md, "The startup screen"): the
 * web's own `createSplashSim` (game/splash.js) with the real debris (game/splashlogo.js) and the
 * real effect pools on a bare scene, stepped at a fixed 1/60 from `WAIT_START` to past the fade,
 * against the Swift port (native/RocketRides/tools/splashtrace).
 *
 *   node tools/splashtrace.mjs                 the web side -> native/RocketRides/build/splash/<case>.web.jsonl
 *   native/RocketRides/tools/splashtrace/build.sh && native/RocketRides/build/splash/splashtrace
 *   node tools/splashtrace.mjs --diff          compare the two
 *
 * Cases: a phone in landscape (852x393, the default path), a square frame, and the phone with a hitch
 * (one 1/30 frame every 37, the `dt` clamp's ceiling) and a skipped frame of real time inside the
 * hit-stop, so the slow motion's edges land between steps. Every frame: the clock, the hit-stop, the
 * shake and its two jitters, the pose, the touchdowns, the burnout's counters, every piece of the
 * debris (to 1e-7, `DEBRIS_TOL`) and every sound asked for, compared to 1e-9; every third frame the pools as three holds
 * them (instance matrices, colours, alphas, the rubber's arrays, the plume's nodes), to 1e-5.
 */
import * as THREE from 'three';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '../native/RocketRides/build/splash');
const STATE_TOL = 1e-9;
// The debris alone: a piece all but flat is slerped by an angle near nothing, and three's early out
// (`cosHalfTheta >= 1`) turns on the last bit of it, so one side stops a step before the other: 3e-8 seen.
const DEBRIS_TOL = 1e-7;
const BUF_TOL = 1e-5;
export const CASES = [
  { name: 'phone', aspect: 852 / 393, hitch: false },
  { name: 'square', aspect: 1, hitch: false },
  { name: 'hitch', aspect: 852 / 393, hitch: true },
];

if (process.argv.includes('--diff')) {
  let failed = false;
  let worstAll = { state: 0, buf: 0 };
  for (const c of CASES) {
    const read = (side) => {
      const p = path.join(dir, `${c.name}.${side}.jsonl`);
      return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : null;
    };
    const web = read('web');
    const native = read('native');
    if (!web || !native) { console.log(`${c.name}: MISSING ${web ? 'native' : 'web'} trace`); failed = true; continue; }
    const worst = { state: 0, buf: 0 };
    let first = null;
    let leaves = 0;
    const walk = (a, b, section, where) => {
      if (typeof a === 'number' && typeof b === 'number') {
        leaves += 1;
        const d = Math.abs(a - b);
        if (d > worst[section]) worst[section] = d;
        if (d > (section === 'buf' ? BUF_TOL : where.includes(' state.debris[') ? DEBRIS_TOL : STATE_TOL)) first ??= { where, web: a, native: b };
        return;
      }
      if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) { first ??= { where, web: `length ${a.length}`, native: `length ${b.length}` }; return; }
        for (let k = 0; k < a.length; k++) walk(a[k], b[k], section, `${where}[${k}]`);
        return;
      }
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (!(k in a) || !(k in b)) { first ??= { where: `${where}.${k}`, web: k in a ? 'present' : 'absent', native: k in b ? 'present' : 'absent' }; continue; }
          walk(a[k], b[k], section, `${where}.${k}`);
        }
        return;
      }
      leaves += 1;
      if (a !== b) first ??= { where, web: a, native: b };
    };
    if (web.length !== native.length) first = { where: 'samples', web: web.length, native: native.length };
    for (let s = 0; s < Math.min(web.length, native.length); s++) {
      walk(web[s].state, native[s].state, 'state', `frame ${web[s].frame} state`);
      walk(web[s].buf, native[s].buf, 'buf', `frame ${web[s].frame} buf`);
    }
    if (first) failed = true;
    worstAll = { state: Math.max(worstAll.state, worst.state), buf: Math.max(worstAll.buf, worst.buf) };
    console.log(`${first ? 'FAIL' : 'ok  '} ${c.name}: ${web.length} samples, ${leaves} values, max state diff ${worst.state.toExponential(2)}, max buf diff ${worst.buf.toExponential(2)}`
      + (first ? `\n     first: ${JSON.stringify(first)}` : ''));
  }
  console.log(`worst: state ${worstAll.state.toExponential(2)}, buf ${worstAll.buf.toExponential(2)}`);
  process.exit(failed ? 1 : 0);
}

const splash = await import('../src/game/splash.js');
const { splashPartPose } = await import('../src/game/splashparts.js');
const { buildLogo, createDebris, LOGO_HEIGHT, DEPTH } = await import('../src/game/splashlogo.js');
const { makeRng } = await import('../src/util/rng.js');
const { createDust } = await import('../src/game/dust.js');
const { createSparks } = await import('../src/game/sparks.js');
const { createFlames } = await import('../src/game/flames.js');
const { createLocoFlame } = await import('../src/game/locoflame.js');
const { createBlast } = await import('../src/game/blast.js');
const { createSkidMarks } = await import('../src/game/skidmarks.js');

const list = (typed, n) => Array.from(typed.subarray(0, n));
const pool = (mesh) => {
  const out = { count: mesh.count, matrices: list(mesh.instanceMatrix.array, mesh.count * 16) };
  if (mesh.instanceColor) out.colors = list(mesh.instanceColor.array, mesh.count * 3);
  const alpha = mesh.geometry.attributes.aAlpha;
  if (alpha) out.alphas = list(alpha.array, mesh.count);
  return out;
};
const node = (o) => ({ p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(), v: o.visible });
const plain = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (ArrayBuffer.isView(v)) return Array.from(v, plain);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, plain(x)]));
  return v ?? null;
};

// The rubber jitters its stamps off Math.random (game/skidmarks.js): seeded per case once the scene
// is built, as the Swift side seeds `mathRandom` (tools/ambienttrace.mjs `seedRandom`, the same mulberry32).
function seedRandom(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

mkdirSync(dir, { recursive: true });
for (const c of CASES) {
  const lines = [];
  const emit = (frame, state, buf = null) => lines.push(JSON.stringify({ frame, state: plain(state), buf: plain(buf) }));
  const aspect = () => c.aspect;
  const scene = new THREE.Scene();
  const logo = buildLogo(splash.logoBase(c.aspect));
  const debris = createDebris(logo);
  const dust = createDust(scene, null, makeRng(11));
  const sparks = createSparks(scene, makeRng(12));
  const flames = createFlames(scene, makeRng(13));
  const plume = createLocoFlame(scene);
  const blast = createBlast(scene, makeRng(14));
  const skids = createSkidMarks(scene);
  const heard = [];
  const sound = {
    play: (name, gain = 1) => heard.push(['play', name, gain]),
    fadeLoco: (s = 0.5) => heard.push(['fadeLoco', s]),
  };
  const rng = makeRng(0x5ef1a5);
  const sim = splash.createSplashSim({ aspect, debris, dust, sparks, flames, plume, blast, skids, sound, rng });

  emit(-1, {
    TOUCHDOWNS: splash.TOUCHDOWNS, BURN_FROM: splash.BURN_FROM, IGNITE: splash.IGNITE, LAND: splash.LAND,
    exitTime: splash.exitTime(c.aspect), fadeAt: splash.fadeAt(c.aspect), length: splash.splashLength(c.aspect),
    zoom: splash.splashZoom(c.aspect), aim: splash.splashAim(c.aspect).toArray(), logoBase: splash.logoBase(c.aspect),
    logoBottom: splash.logoBottom(c.aspect), dropHeight: splash.dropHeight(c.aspect), LOGO_HEIGHT, DEPTH,
    homes: logo.pieces.map((p) => p.home.toArray()),
  });
  // After the scene is built: three draws every object's uuid off Math.random.
  seedRandom(7);
  sim.state.clock = splash.WAIT_START;
  const end = splash.splashLength(c.aspect) + 0.3;
  for (let frame = 0; sim.state.clock < end; frame++) {
    let dt = 1 / 60;
    if (c.hitch && frame % 37 === 20) dt = 1 / 30;
    const t = sim.step(dt);
    const s = sim.state;
    const p = s.pose;
    emit(frame, {
      t, dt, hitStop: s.hitStop, shake: s.shake, shakeRight: s.shakeRight, shakeUp: s.shakeUp,
      touched: s.touched, ignited: s.ignited, lastSkid: s.lastSkid, burning: s.burning, burnPuff: s.burnPuff, burnRubber: s.burnRubber,
      patch: s.patch,
      pose: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, roll: p.roll, squash: p.squash, along: p.along, wheelie: p.wheelie, steer: p.steer },
      debris: debris.state.map((d) => [...d.pos.toArray(), ...d.quat.toArray(), ...d.vel.toArray(), ...d.spin.toArray(), d.loose, d.grounded, d.kicked]),
      settled: debris.settled(),
      part: splashPartPose(t, { from: splash.STAGE_IN, land: splash.LAND, touchdowns: splash.TOUCHDOWNS, burn: splash.BURN_FROM, ignite: splash.IGNITE }),
      heard: heard.splice(0),
    }, frame % 3 === 0 ? {
      dust: pool(dust.mesh), sparks: pool(sparks.mesh), flames: pool(flames.mesh), rings: pool(blast.ringMesh),
      skids: { positions: skids.mesh.geometry.attributes.position.array, colors: skids.mesh.geometry.attributes.color.array },
      plume: {
        state: { ...plume.state },
        group: node(plume.group),
        frames: plume.group.children[0].children.map((f) => f.visible),
        opacity: plume.materials[0].opacity,
      },
    } : null);
  }
  writeFileSync(path.join(dir, `${c.name}.web.jsonl`), `${lines.join('\n')}\n`);
  console.log(`${c.name}: ${lines.length} samples, ending at ${sim.state.clock.toFixed(3)} s`);
}
