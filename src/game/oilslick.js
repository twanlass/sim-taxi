import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { CAR_LEN, STOP_SETBACK, airborneHeight, knockCar } from '../sim/traffic.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { OIL_TIP } from '../geometry/oilplate.js';

/**
 * The oil slick (shop part `oil`). Tyler, 2026-12-27: "oil slick from your license plate; shoots oil behind
 * you when cops are chasing you causing them to spin out when they hit the oil slicks".
 *
 * It is an item (`spot`, game/upgrades.js): one slick and it is used up. It fires by itself, so there is no new
 * button: a cop close on the tail, and the plate flips up, the nozzle comes out and pours for as long as it takes
 * to lay the slick, then the plate snaps shut (`spent`) and the owner takes it off the taxi. The slick stays on the road where it landed, and **anything that drives onto it spins**: the cop it was for,
 * ordinary traffic, and the taxi, if it comes back round. A cop that spins is out of the chase for good
 * (`onOut`), which is what makes this a different part from the roof goose, whose cops are after the taxi
 * again in under three seconds.
 *
 * The sim is pure of the renderer (`createOilSlick`, for tools/probe.mjs); `createOilPuddles` draws it.
 */

// --- The plate ------------------------------------------------------------------------------------
const FLIP = 0.16;           // s up, and the nozzle out behind it
const SHUT = 0.24;           // s home
const RELOAD = 1.5;          // s before it tries again, after a pour that never landed
const POUR_MAX = 0.9;        // s, for a taxi too slow to lay a whole slick
const FIRE_NEAR = 3.6;       // units behind, middle to middle: any nearer and it is over the oil already
const FIRE_FAR = 15;
const FIRE_CONE = 0.55;      // rad either side of dead astern
const FIRE_MIN_V = 4;        // u/s: poured standing still it is a puddle under the taxi's own bumper
// --- The slick ------------------------------------------------------------------------------------
export const SLICK_LEN = 5;  // units along the road, before its round ends
export const SLICK_HALF = 1.45; // half its width: a car's track and a bit, in a lane 4 wide
const LAY = 0.4;             // units between the points it is laid through
export const SLICK_LIFE = 22; // s
export const SLICK_FADE = 2.5; // s of that, drying up
const MAX_SLICKS = 4;
const ARM = 2.6;             // units off a new slick the taxi has to get before it can spin on it
// --- The spin -------------------------------------------------------------------------------------
const SLIDE = 1.25;          // s
const CARRY = 0.36;          // of its speed times SLIDE: how far it slides
const SLIDE_MAX = 8.5;       // units
const SPIN_MIN_V = 3;        // u/s: a car creeping over it only gets its tires dirty
const PAST_LINE = 1.6;       // units past its stop line a car may come to rest
const BUMPER = 2.9;          // middle to middle, where a slide runs into the car ahead
const COP_STUN = 3.4;        // s sat there afterwards
const CAR_STUN = 1.1;
const TAXI_SPIN = 0.95;      // s, and it keeps rolling the whole way round
const TAXI_KEEP = 0.72;      // of its speed

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (u) => u * u * (3 - 2 * u);

/** How far `(x, z)` is from the line a slick was poured along. */
function offLine(slick, x, z) {
  const { points } = slick;
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[Math.min(points.length - 1, i + 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = dx * dx + dz * dz;
    const t = l > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l)) : 0;
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
  }
  return best;
}

/**
 * @param cars     the sim's car list (taxi included)
 * @param taxi     the taxi's car object
 * @param fitted   () => whether it is on
 * @param chasers  () => cars after the taxi
 * @param road     (x, z) => whether oil can lie there: flat road
 * @param room     (x, z) => whether a sliding car could be there
 * @param pose     `{ flip, out, pour }`, each 0..1
 * @param onOut    (cop) => a cop has spun: it is out of the chase
 */
export function createOilSlick({
  cars, taxi, fitted = () => false, chasers = () => [], road = () => true, room = () => true, pose = () => {}, onOut = () => {},
}) {
  let clock = 0;
  let act = null;              // { kind: 'flip' | 'pour' | 'shut', t }
  let reload = 0;
  let slicks = [];
  let laying = null;
  let spins = [];
  let poured = false;          // whether this pour laid anything
  let turn = 1;
  let mine = null;             // the taxi's own spin, `{ t, dir }`
  let shown = null;
  const listeners = { fire: [], spent: [], spin: [], stop: [], hit: [] };
  const tell = (what, ...args) => { for (const cb of listeners[what]) cb(...args); };

  const tip = () => {
    const back = OIL_TIP.x * TAXI_SCALE;
    return { x: taxi.x + Math.cos(taxi.yaw) * back, z: taxi.z - Math.sin(taxi.yaw) * back };
  };
  const spinning = (car) => spins.some((s) => s.car === car);

  /** The cop this would be for: close behind, coming the same way. */
  function onTail() {
    if (taxi.v < FIRE_MIN_V || taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.05) return null;
    const at = tip();
    if (!road(at.x, at.z)) return null;
    for (const c of chasers()) {
      if (c.crashed || c.staged || c.stun > 0 || spinning(c)) continue;
      const dx = c.x - taxi.x;
      const dz = c.z - taxi.z;
      const far = Math.hypot(dx, dz);
      if (far < FIRE_NEAR || far > FIRE_FAR) continue;
      if (Math.abs(wrap(Math.atan2(-dz, dx) - taxi.yaw - Math.PI)) > FIRE_CONE) continue;
      if (Math.cos(c.yaw - taxi.yaw) > 0.5) return c;
    }
    return null;
  }

  function lay() {
    const at = tip();
    if (!road(at.x, at.z) || airborneHeight(taxi) > 0.05) return false;
    const last = laying.points[laying.points.length - 1];
    const step = last ? Math.hypot(at.x - last.x, at.z - last.z) : Infinity;
    if (step < LAY) return true;
    // Evenly spaced however far the taxi went this frame.
    const n = last ? Math.floor(step / LAY) : 1;
    for (let k = 1; k <= n && laying.length < SLICK_LEN; k++) {
      const u = last ? (k * LAY) / step : 1;
      laying.points.push(last ? { x: last.x + (at.x - last.x) * u, z: last.z + (at.z - last.z) * u } : at);
      if (last) laying.length += LAY;
    }
    return laying.length < SLICK_LEN;
  }

  function plate(dt) {
    reload -= dt;
    if (!act) {
      if (!fitted() || reload > 0) return;
      const cop = onTail();
      if (!cop) return;
      act = { kind: 'flip', t: 0 };
      tell('fire', cop);
    }
    act.t += dt;
    if (act.kind === 'flip' && act.t >= FLIP) {
      act = { kind: 'pour', t: 0 };
      laying = { points: [], length: 0, age: 0, seed: (clock * 13.7) % 100, met: new Set(), armed: false };
      slicks.push(laying);
      if (slicks.length > MAX_SLICKS) slicks.shift();
    }
    if (act.kind === 'pour') {
      const more = lay();
      if (!more || act.t >= POUR_MAX || taxi.crashed || taxi.staged || !fitted()) {
        poured = laying.points.length > 0;
        slicks = slicks.filter((s) => s.points.length);
        laying = null;
        act = { kind: 'shut', t: 0 };
      }
    }
    if (act.kind === 'shut' && act.t >= SHUT) { act = null; reload = RELOAD; if (poured) tell('spent'); }
  }

  /** Whether `car`, or either end of it, is on `slick`. */
  function on(slick, car) {
    const fx = Math.cos(car.yaw) * CAR_LEN * 0.3;
    const fz = -Math.sin(car.yaw) * CAR_LEN * 0.3;
    const reach = SLICK_HALF * 0.8;
    return offLine(slick, car.x + fx, car.z + fz) < reach || offLine(slick, car.x - fx, car.z - fz) < reach;
  }

  function start(car, slick) {
    slick.met.add(car);
    turn = -turn;
    const v = Math.abs(car.v);
    const cop = Boolean(car.police);
    const far = Math.min(SLIDE_MAX, v * SLIDE * CARRY);
    // Round twice and left askew. A truck only fishtails: right round, it would have to be turned about
    // again in the road before it could drive off.
    const askew = 0.45 + 0.4 * Math.abs(Math.sin(clock * 37.1 + car.x));
    spins.push({
      car, t: 0, cop, dir: turn, far, gone: 0, yaw: 0,
      way: { x: Math.cos(car.yaw), z: -Math.sin(car.yaw) },
      side: turn * 0.16, to: car.isTruck ? 0 : Math.PI * 2 * (cop ? 2 : 1) + askew,
    });
    knockCar(car, 0, 0, 0, SLIDE);
    if (cop) onOut(car);
    tell('spin', car, v);
  }

  /**
   * One car sliding. Along its own lane it is real road, so the queue behind it knows where it is; the rest, and
   * whatever would carry it over its stop line, is the knock's offset, which it drives out of afterwards
   * (`applyKnock`, sim/traffic.js).
   */
  function slide(s, dt) {
    const { car } = s;
    if (car.crashed || car.staged || car.gloved || !car.knock || !cars.includes(car)) return false;
    s.t += dt;
    const u = Math.min(1, s.t / SLIDE);
    const k = car.knock;
    k.t = 0;
    k.vx = k.vz = k.spin = 0;
    const swung = car.isTruck ? 0.75 * Math.sin(u * Math.PI * 3) * (1 - u) : s.to * (1 - (1 - u) ** 2.4);
    k.yaw += s.dir * (swung - s.yaw);
    s.yaw = swung;
    car.joltRoll = -s.dir * 0.16 * Math.sin(Math.min(1, u * 1.15) * Math.PI) * (1 + 0.4 * Math.sin(s.t * 19));
    const gone = s.far * (1 - (1 - u) ** 2);
    const step = gone - s.gone;
    s.gone = gone;
    if (step > 0 && !s.held) {
      const dx = (s.way.x - s.way.z * s.side) * step;
      const dz = (s.way.z + s.way.x * s.side) * step;
      const nose = 1.5;
      const ahead = cars.find((c) => c !== car && !c.crashed && !c.staged
        && (c.x - car.x) * s.way.x + (c.z - car.z) * s.way.z > 0
        && Math.hypot(c.x - car.x, c.z - car.z) < BUMPER);
      if (ahead) {
        s.held = true;
        if (ahead !== taxi) knockCar(ahead, s.way.x * 5, s.way.z * 5, s.dir * 1.6, 0.8);
        tell('hit', car, { x: (car.x + ahead.x) / 2, z: (car.z + ahead.z) / 2 }, ahead);
      } else if (!room(car.x + dx + s.way.x * nose, car.z + dz + s.way.z * nose)) {
        s.held = true;
        tell('hit', car, { x: car.x + s.way.x * nose, z: car.z + s.way.z * nose }, null);
      } else {
        let ox = dx;
        let oz = dz;
        if (car.state === 'drive' && car.lane?.path) {
          const t = car.lane.path.tangentAt(car.s);
          const along = Math.max(0, dx * t.x + dz * t.z);
          const ds = Math.min(along, Math.max(0, car.lane.length - STOP_SETBACK - 0.3 - car.s));
          car.s += ds;
          ox -= t.x * ds;
          oz -= t.z * ds;
          const over = along - ds;
          s.over = (s.over ?? 0) + over;
          if (s.over > PAST_LINE) { ox -= t.x * over; oz -= t.z * over; }
        }
        k.x += ox;
        k.z += oz;
      }
    }
    car.v = 0;
    car.stun = Math.max(car.stun, 0.3);
    if (u < 1) return true;
    car.joltRoll = 0;
    car.stun = s.cop ? COP_STUN : CAR_STUN;
    tell('stop', car);
    return false;
  }

  /** The taxi's own: once round while it rolls on, with nobody steering (`oilYaw`, game/freedrive.js). */
  function spinTaxi(dt) {
    if (!mine) return;
    mine.t += dt;
    const u = Math.min(1, mine.t / TAXI_SPIN);
    const over = u >= 1 || taxi.crashed || taxi.staged;
    taxi.oilYaw = over ? 0 : mine.dir * Math.PI * 2 * smooth(u);
    if (over) { mine = null; tell('stop', taxi); }
  }

  function update(dt) {
    clock += dt;
    plate(dt);
    for (const slick of slicks) {
      slick.age += dt;
      if (slick.age > SLICK_LIFE - SLICK_FADE * 0.5) continue;
      for (const car of cars) {
        if (car === taxi) {
          if (slick === laying) continue;
          const off = offLine(slick, taxi.x, taxi.z);
          if (off > SLICK_HALF + ARM) slick.armed = true;
          if (!slick.armed || mine || taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.05) continue;
          if (Math.abs(taxi.v) < FIRE_MIN_V || !on(slick, taxi)) continue;
          slick.armed = false;
          turn = -turn;
          mine = { t: 0, dir: turn };
          taxi.v *= TAXI_KEEP;
          tell('spin', taxi, taxi.v);
          continue;
        }
        if (slick.met.has(car) || car.crashed || car.staged || car.gloved || car.v < SPIN_MIN_V) continue;
        if (Math.abs(car.x - slick.points[0].x) > 14 || Math.abs(car.z - slick.points[0].z) > 14) continue;
        if (spinning(car) || !on(slick, car)) continue;
        start(car, slick);
      }
    }
    slicks = slicks.filter((s) => s.age < SLICK_LIFE);
    spins = spins.filter((s) => slide(s, dt));
    spinTaxi(dt);
    const t = act?.t ?? 0;
    const flip = !act ? 0 : act.kind === 'flip' ? smooth(Math.min(1, t / FLIP)) : act.kind === 'pour' ? 1 : 1 - Math.min(1, t / SHUT) ** 2;
    const next = { flip, out: act?.kind === 'flip' ? flip * flip : flip, pour: act?.kind === 'pour' ? Math.min(1, t / 0.06) : 0, t: clock };
    if (act || shown) pose(next);
    shown = act;
  }

  return {
    update,
    /** What is on the road: `{ points, length, age, seed }`, for the drawing. */
    slicks: () => slicks,
    pouring: () => laying !== null,
    /** Cars going round right now. */
    spinning: () => spins.map((s) => s.car),
    ready: () => fitted() && !act && reload <= 0,
    listen: (what, cb) => { listeners[what].push(cb); },
    reset() {
      for (const s of spins) s.car.joltRoll = 0;
      spins = [];
      slicks = [];
      laying = act = mine = shown = null;
      reload = 0;
      taxi.oilYaw = 0;
      pose({ flip: 0, out: 0, pour: 0, t: 0 });
    },
  };
}

// --- The drawing ----------------------------------------------------------------------------------
//
// One mesh, MAX_SLICKS patches of ROWS x COLS vertices with their color and alpha in the vertex, like the tire
// marks (game/skidmarks.js): nothing in it needs a shader of its own, so it is the same on both renderers. A
// flat black patch reads as a hole or a shadow at play zoom. What says oil is the rainbow round its rim, and a
// pale glint on the side toward the sun.
const ROWS = 60;
const COLS = 23;
const DROPS = 5;             // loose ones round the edge
const DROP_N = 10;
const VERTS = ROWS * COLS + DROPS * (DROP_N * 2 + 1);
const Y = 0.047;             // over the tire marks and the mud, under everything that stands up
const CAP = SLICK_HALF;      // its ends are round
const SPREAD = 0.45;         // s a stretch of it takes to run out to its full width
const SUN = { x: -0.62, z: -0.78 }; // up-screen, where the glint sits
const across = Array.from({ length: COLS }, (_, i) => { const u = (i / (COLS - 1)) * 2 - 1; return Math.sign(u) * Math.abs(u) ** 0.72; });
const wave = (a, s) => Math.sin(a * 1.9 + s) * 0.58 + Math.sin(a * 4.3 + s * 2.3) * 0.42;

export function createOilPuddles(scene) {
  const total = MAX_SLICKS * VERTS;
  const positions = new Float32Array(total * 3).fill(0);
  const colors = new Float32Array(total * 4);
  const index = [];
  for (let m = 0; m < MAX_SLICKS; m++) {
    const base = m * VERTS;
    for (let r = 0; r < ROWS - 1; r++) for (let c = 0; c < COLS - 1; c++) {
      const a = base + r * COLS + c;
      const b = a + COLS;
      index.push(a, b + 1, b, a, a + 1, b + 1);
    }
    for (let d = 0; d < DROPS; d++) {
      const mid = base + ROWS * COLS + d * (DROP_N * 2 + 1);
      for (let i = 0; i < DROP_N; i++) {
        const j = (i + 1) % DROP_N;
        const [a, b] = [mid + 1 + i, mid + 1 + j];
        index.push(mid, b, a, a, b, b + DROP_N, a, b + DROP_N, a + DROP_N);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, unlitMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  mesh.name = 'oil-slicks';
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const ink = color('oilInk');
  const film = ['oilFilmGold', 'oilFilmPink', 'oilFilmViolet', 'oilFilmTeal'].map((n) => color(n));
  const shine = color('oilShine');
  const tone = new THREE.Color();
  const rim = new THREE.Color();

  /** Its color and alpha `e` units in from the edge; `n` wanders the bands, `lit` is how far it faces the sun. */
  function shade(v, e, n, lit, alpha) {
    // Round the rim the film is thin and runs through its colors; further in it is black.
    const band = Math.max(0, Math.min(film.length - 1.001, (e - 0.1) / 0.13 + n * 0.9));
    const i = Math.floor(band);
    rim.copy(film[i]).lerp(film[i + 1], band - i);
    const thin = Math.max(0, 1 - Math.abs(e - 0.32 - n * 0.08) / 0.3);
    tone.copy(ink).lerp(rim, 0.78 * thin * (0.7 + 0.5 * n));
    const glint = Math.max(0, 1 - Math.abs(e - 0.5) / 0.17) * Math.max(0, lit - 0.55) / 0.45;
    tone.lerp(shine, 0.85 * glint);
    colors[v * 4] = tone.r;
    colors[v * 4 + 1] = tone.g;
    colors[v * 4 + 2] = tone.b;
    colors[v * 4 + 3] = alpha * Math.min(1, e / 0.1) * 0.95;
  }

  /** The point `s` units along a poured line, past either end of it too, and which way it runs there. */
  function along(points, s) {
    const n = points.length;
    if (n < 2) return { x: points[0].x, z: points[0].z, tx: 1, tz: 0 };
    const at = Math.max(0, Math.min(n - 1.0001, s / LAY));
    const i = Math.floor(at);
    const a = points[i];
    const b = points[i + 1];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / l;
    const tz = (b.z - a.z) / l;
    const past = s < 0 ? s : Math.max(0, s - (n - 1) * LAY);
    const u = at - i;
    return { x: a.x + (b.x - a.x) * u + tx * past, z: a.z + (b.z - a.z) * u + tz * past, tx, tz };
  }

  function put(v, x, z) {
    positions[v * 3] = x;
    positions[v * 3 + 1] = Y;
    positions[v * 3 + 2] = z;
  }

  function draw(m, slick) {
    const base = m * VERTS;
    const { points, seed, age } = slick;
    const length = (points.length - 1) * LAY;
    // The near end was laid first, and has had longest to run.
    const run = Math.min(1, age / SPREAD);
    const cap = CAP * (0.35 + 0.65 * run);
    const fade = Math.min(1, Math.max(0, (SLICK_LIFE - age) / SLICK_FADE));
    const grown = (0.4 + 0.6 * run) * (0.94 + 0.06 * Math.min(1, age / 3)) * (0.75 + 0.25 * fade);
    for (let r = 0; r < ROWS; r++) {
      // More rows at the round ends, where the outline turns.
      const u = (r / (ROWS - 1)) * 2 - 1;
      const s = length / 2 + (Math.sign(u) * (1 - (1 - Math.abs(u)) ** 1.5)) * (length / 2 + cap);
      const end = Math.min(s + cap, length + cap - s);
      const round = end >= cap ? 1 : Math.sqrt(Math.max(0, 1 - ((cap - end) / cap) ** 2));
      const p = along(points, s);
      for (let c = 0; c < COLS; c++) {
        const w = across[c];
        const side = w < 0 ? -1 : 1;
        const half = SLICK_HALF * grown * round * (1 + 0.2 * wave(s, seed + side * 9));
        const x = p.x - p.tz * w * half;
        const z = p.z + p.tx * w * half;
        const v = base + r * COLS + c;
        put(v, x, z);
        // In from the nearer of its side and its end.
        const e = Math.min(half * (1 - Math.abs(w)), Math.max(0, end) * 0.9);
        const ox = side * -p.tz * Math.abs(w) + (s < length / 2 ? -1 : 1) * p.tx * (1 - round) * 1.5;
        const oz = side * p.tx * Math.abs(w) + (s < length / 2 ? -1 : 1) * p.tz * (1 - round) * 1.5;
        const o = Math.hypot(ox, oz) || 1;
        shade(v, e, wave(x * 0.7 + z * 1.1, seed), (ox * SUN.x + oz * SUN.z) / o, fade);
      }
    }
    for (let d = 0; d < DROPS; d++) {
      const mid = base + ROWS * COLS + d * (DROP_N * 2 + 1);
      const roll = (k) => { const n = Math.sin(seed * 7.3 + d * 41.7 + k * 17.1) * 4375.8; return n - Math.floor(n); };
      const s = roll(1) * length;
      const p = along(points, s);
      const off = (roll(2) < 0.5 ? -1 : 1) * SLICK_HALF * (1.12 + 0.3 * roll(3));
      // Thrown out as that stretch lands.
      const size = (0.12 + 0.2 * roll(4)) * Math.min(1, Math.max(0, age - 0.12) / 0.2) * (0.6 + 0.4 * fade);
      const x = p.x - p.tz * off;
      const z = p.z + p.tx * off;
      put(mid, x, z);
      shade(mid, 0.9, 0, 0, fade);
      for (let i = 0; i < DROP_N; i++) {
        const a = (i / DROP_N) * Math.PI * 2;
        const [ax, az] = [Math.cos(a), Math.sin(a)];
        put(mid + 1 + i, x + ax * size * 0.75, z + az * size * 0.75);
        shade(mid + 1 + i, 0.34, wave(a, seed), 0, fade);
        put(mid + 1 + DROP_N + i, x + ax * size, z + az * size);
        shade(mid + 1 + DROP_N + i, 0, 0, 0, fade);
      }
    }
  }

  const still = new WeakSet();   // done running, and not drying yet: nothing to redraw
  let last = [];
  // Drawn empty at first, so its program is linked at boot and not on the frame a cop turns up.
  let warm = 3;
  return {
    mesh,
    /** `light` dims it with the day: it is unlit, and a rainbow at midnight is a lamp. */
    update(slicks, light = 1) {
      mesh.visible = slicks.length > 0 || warm-- > 0;
      if (!slicks.length) { last = []; return; }
      mesh.material.color.setScalar(light);
      let touched = false;
      for (let m = 0; m < MAX_SLICKS; m++) {
        const slick = slicks[m];
        if (!slick?.points.length) {
          if (last[m]) { positions.fill(0, m * VERTS * 3, (m + 1) * VERTS * 3); touched = true; }
          last[m] = null;
          continue;
        }
        if (last[m] === slick && still.has(slick)) {
          if (slick.age < SLICK_LIFE - SLICK_FADE) continue;
          still.delete(slick);
        }
        draw(m, slick);
        last[m] = slick;
        touched = true;
        if (slick.age > 3.2 && slick.age < SLICK_LIFE - SLICK_FADE) still.add(slick);
      }
      if (!touched) return;
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
    },
  };
}
