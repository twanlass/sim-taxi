import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, softenNormals, unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { GPU } from '../util/gpu.js';
import { instanceAlpha } from '../util/gpunodes.js';
import { skipWhenEmpty } from '../util/emptypools.js';
import { KERB_H } from '../city/ground.js';
import { KERB_IN } from '../city/hydrants.js';
import { markOccluder, unmarkOccluder } from './ssao.js';
import { BIG_HITS } from './bighits.js';

// The fire hydrants (Tyler, 2026-12-28: "When hit, water shoots into the air for a bit until turned
// off"). city/hydrants.js says where they stand.
//
// The taxi takes the hydrant off at its bolts and the main lets go: a column of water over the roofs
// of the cars, falling back as rain on a street that goes dark and wet under it. `GUSH` seconds in,
// somebody at the water company finds the valve, and it coughs its way down to nothing and dries.
// The hydrant bounces off up the street and lies where it stops. What is left is the flange, until
// the shift is over (`restore`, from the same black screen that wipes the paint).
//
// It costs the taxi nothing, the post box's terms (game/streetprops.js), and any touch at all counts:
// steered on to the pavement, or carried up on to it by an overtake.
//
// **The water is thrown, not modelled.** Every drop is ballistic from the pipe, stretched along the
// way it is going, so the ones going up overlap into a column and the ones coming down come apart
// into rain with nothing deciding which is which.

/** Seconds at full pressure, seconds coughing down to nothing, and seconds to dry. */
export const GUSH = 9;
export const DIE = 2.6;
const DRY = 9;
/** How high it goes, in world units: a storey and a half, four times the height of the taxi. */
const JET_H = 6.6;
const GRAVITY = 17;
const JET_V = Math.sqrt(2 * GRAVITY * JET_H);
const RATE = 260;              // drops a second at full pressure
const MIST_RATE = 34;
// One gusher keeps about 450 in the air. Two and a half of them before the oldest drops go early.
const MAX_DROPS = 1100;
/** Wet patches: one a gusher, the oldest given up for a fourth. */
const PATCHES = 3;

const SCALE = 1.2;
export const HYDRANT_R = 0.28;
const FLANGE_H = 0.1;
const TAXI_HALF_LEN = 2.0;
const TAXI_HALF_W = 1.0;
const SMASH_V = 1;
/** A taxi higher than this off the ground goes over it. */
const CLEAR_Y = 1;
const BOUNCE = 0.42;
const ROAD_LIFE = 6;
const FADE = 0.6;
const FLOOR = KERB_H + 0.01;
/** The road lies this far over 0 for a wet patch, and the pavement this far over itself. */
const WET_LIFT = 0.03;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (t) => t * t * (3 - 2 * t);
const UP = new THREE.Vector3(0, 1, 0);

// The main lets go at more than it can hold: the column opens most of twice its height (`pressure` is the
// square of the speed, so height goes with it) and falls back to `JET_H` over the first second and a half.
const SURGE = BIG_HITS ? 1 : 0;
/** What the hydrant leaves with, straight up: a base and a share of the car's speed, u/s. */
const BLOW = BIG_HITS ? [12.5, 0.3] : [9.5, 0.2];

/** The pressure `t` seconds after the hit: up in a blink, held, then failing in coughs. */
export function pressure(t) {
  if (t <= 0 || t >= GUSH + DIE) return 0;
  if (t < GUSH) return smooth(clamp01(t / 0.18)) * (1 + SURGE * Math.exp(-t * 2) + 0.04 * Math.sin(t * 9) + 0.03 * Math.sin(t * 23));
  const k = (t - GUSH) / DIE;
  return (1 - k) * (0.62 + 0.38 * Math.cos(k * k * Math.PI * 9));
}

const part = (geo, name) => bakeColor(geo, color(name));
const lathe = (points, name) => part(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 18), name);

/** What stays bolted to the pavement: the flange, and the dark mouth of the pipe. */
export function flangeGeometry() {
  const parts = [
    lathe([[0.27, 0], [0.27, 0.07], [0.245, FLANGE_H], [0.12, FLANGE_H]], 'hydrantDark'),
    lathe([[0.12, FLANGE_H], [0.11, 0.03], [0, 0.03]], 'hydrantPipe'),
  ];
  return softenNormals(mergeGeometries(parts, false), 50);
}

/** The hydrant itself, standing on y = 0 with its big outlet facing +X, the road. */
export function hydrantGeometry() {
  const parts = [
    // Foot, barrel, the collar under the bonnet.
    lathe([[0, 0], [0.24, 0], [0.24, 0.07], [0.175, 0.1], [0.165, 0.52], [0.22, 0.55], [0.22, 0.61], [0.18, 0.63]], 'hydrantRed'),
    // The bonnet and the nut on top of it.
    lathe([[0.2, 0.62], [0.195, 0.68], [0.15, 0.77], [0.07, 0.82], [0.065, 0.9], [0, 0.9]], 'hydrantCap'),
  ];
  const outlet = (r, reach, turn) => {
    const barrel = lathe([[r * 0.8, 0], [r * 0.8, reach]], 'hydrantRed');
    const cap = lathe([[r, reach - 0.03], [r, reach + 0.05], [r * 0.45, reach + 0.07], [r * 0.4, reach + 0.12], [0, reach + 0.12]], 'hydrantCap');
    for (const geo of [barrel, cap]) {
      geo.rotateZ(-Math.PI / 2);
      geo.rotateY(turn);
      geo.translate(0, 0.42, 0);
      parts.push(geo);
    }
  };
  outlet(0.12, 0.2, 0);
  outlet(0.095, 0.19, Math.PI / 2);
  outlet(0.095, 0.19, -Math.PI / 2);
  return softenNormals(mergeGeometries(parts, false), 50);
}

/**
 * @param plan      `planHydrants`' answer
 * @param airborne  (taxi) => how far off the ground it is
 *
 * @param live      build the water even for an empty plan: Edit mode may put the first one down (game/propplace.js)
 *
 * `update(dt, taxi, groundAt, dark)` runs after the traffic step; `groundAt(x, z)` is the surface
 * there, and `dark` is 0 at noon and 1 at night.
 */
export function createHydrants(scene, plan, { rng, airborne = () => 0, live: editable = false } = {}) {
  const group = new THREE.Group();
  group.name = 'hydrants';
  const listeners = [];
  const none = { group, list: [], entryObjects: [], drops: null, onSmash() {}, update() {}, restore() {}, smash() {} };
  if (!plan.length && !editable) return none;
  scene.add(group);

  const material = propMaterial({ smooth: true });
  // Each hydrant on a holder of its own for the entrance wave, which scales things and not instances.
  // Two small meshes a hydrant, sharing two geometries.
  const whole = hydrantGeometry();
  const flange = flangeGeometry();
  const make = (p) => {
    const holder = new THREE.Group();
    holder.name = 'hydrant';
    holder.position.set(p.x, FLOOR, p.z);
    const foot = new THREE.Mesh(flange, material);
    const body = new THREE.Mesh(whole, material);
    const yaw = Math.atan2(-p.nz, p.nx);
    for (const mesh of [foot, body]) {
      mesh.scale.setScalar(SCALE);
      mesh.rotation.y = yaw;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      holder.add(mesh);
    }
    body.position.y = FLANGE_H * SCALE;
    group.add(holder);
    return {
      ...p, holder, body, yaw, state: 'up', t: 0, owed: 0, mist: 0, patch: null,
      vel: new THREE.Vector3(), axis: new THREE.Vector3(), spin: 0, down: null,
      entry: { object: holder, x: p.x, z: p.z, rand: hash01(p.x, p.z) },
    };
  };
  const list = plan.map(make);
  markOccluder(group);

  // --- The water ---------------------------------------------------------------
  const geometry = new THREE.IcosahedronGeometry(0.5, 1);
  const alphas = new Float32Array(MAX_DROPS);
  geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));
  // Lit, with a floor under it: the tyre spray's recipe (game/spray.js), so it goes dark with the city
  // at night and still catches the sky from every side.
  const wet = new THREE.MeshLambertMaterial({
    color: 0xffffff, emissive: color('hydrantGlow'), transparent: true, depthWrite: false,
  });
  wet.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= vAlpha;');
  };
  const glow = wet.emissive.clone();
  if (GPU) instanceAlpha(wet);
  const drops = skipWhenEmpty(new THREE.InstancedMesh(geometry, wet, MAX_DROPS));
  drops.name = 'hydrant-water';
  drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  drops.frustumCulled = false;   // a moving InstancedMesh, see CLAUDE.md
  drops.renderOrder = 6;         // with the fire engine's hose
  scene.add(drops);

  const JET = 0, MIST = 1, SPLASH = 2;
  const pool = Array.from({ length: MAX_DROPS }, () => ({
    life: 0, age: 0, kind: JET, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0,
  }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const size = new THREE.Vector3();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const pale = color('waterSpray');
  const blue = color('hydrantWater');
  const tint = new THREE.Color();
  for (let i = 0; i < MAX_DROPS; i++) { drops.setMatrixAt(i, zero); drops.setColorAt(i, pale); }
  let next = 0;
  let live = 0;

  function drop(kind, x, y, z, vx, vy, vz, r, life) {
    const p = pool[next];
    if (p.life <= 0) live += 1;
    Object.assign(p, { kind, x, y, z, vx, vy, vz, size: r, life, age: 0 });
    drops.setColorAt(next, tint.copy(pale).lerp(blue, kind === JET ? rng.range(0, 0.85) : 0));
    drops.instanceColor.needsUpdate = true;
    next = (next + 1) % MAX_DROPS;
  }

  function gush(h, dt, taxi) {
    const p = pressure(h.t);
    const y = FLOOR + FLANGE_H * SCALE;
    // Under the taxi it has nowhere to go but out: a skirt of water from under the sills.
    const under = taxi && airborne(taxi) < CLEAR_Y && covers(taxi, h, 0);
    h.owed += dt * RATE * Math.min(1, p * 1.4);
    for (; h.owed >= 1; h.owed -= 1) {
      const a = rng.range(-Math.PI, Math.PI);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      if (under) {
        const v = rng.range(4, 9) * p;
        drop(JET, h.x + cos * 0.9, y + 0.1, h.z + sin * 0.9, cos * v, rng.range(1.5, 4.5) * p, sin * v, rng.range(0.1, 0.24), 3);
        continue;
      }
      // Most of it straight up; what is not falls away early, which is what gives the column its skirt.
      const lift = JET_V * Math.sqrt(p) * (rng.chance(0.72) ? rng.range(0.88, 1.02) : rng.range(0.4, 0.85));
      const out = rng.range(0.05, 1) ** 1.6 * 2.3;
      drop(JET, h.x + cos * 0.07, y + rng.range(0, 0.3), h.z + sin * 0.07, cos * out, lift, sin * out, rng.range(0.1, 0.24), 3);
    }
    h.mist += dt * MIST_RATE * p;
    for (; h.mist >= 1; h.mist -= 1) {
      const a = rng.range(-Math.PI, Math.PI);
      const top = under ? 0.8 : JET_H * p * rng.range(0.25, 0.95);
      drop(MIST, h.x + Math.cos(a) * 0.4, y + top, h.z + Math.sin(a) * 0.4, Math.cos(a) * 0.9, 0.3, Math.sin(a) * 0.9, rng.range(0.8, 1.4), rng.range(0.6, 1));
    }
  }

  function stepDrops(dt, groundAt) {
    if (!live) return;
    for (let i = 0; i < MAX_DROPS; i++) {
      const p = pool[i];
      if (p.life <= 0) continue;
      p.age += dt;
      let gone = p.age >= p.life;
      if (!gone && p.kind !== SPLASH) {
        p.vy -= (p.kind === MIST ? 3 : GRAVITY) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        // Only asked about near the ground: the test behind it is a walk over the roads.
        if (p.kind === JET && p.vy < 0 && p.y < FLOOR + 0.1) {
          const floor = groundAt(p.x, p.z);
          if (p.y <= floor + 0.05) {
            if (rng.chance(0.5)) Object.assign(p, { kind: SPLASH, y: floor + 0.06, age: 0, life: 0.26 });
            else gone = true;
          }
        }
      }
      if (gone) {
        p.life = 0;
        live -= 1;
        alphas[i] = 0;
        drops.setMatrixAt(i, zero);
        continue;
      }
      const t = p.age / p.life;
      at.set(p.x, p.y, p.z);
      if (p.kind === JET) {
        const v = Math.hypot(p.vx, p.vy, p.vz);
        q.setFromUnitVectors(UP, dir.set(p.vx, p.vy, p.vz).divideScalar(Math.max(v, 1e-3)));
        // Fat and round where it hangs at the top, thin and long where it is moving.
        const fresh = clamp01(p.age * 6);
        const s = p.size * (0.7 + 0.5 * fresh);
        size.set(s, s * (1 + v * 0.3), s);
        alphas[i] = p.vy > 0 ? 0.75 : 0.6;
      } else if (p.kind === MIST) {
        q.identity();
        const s = p.size * (0.6 + 1.1 * t);
        size.set(s, s * 0.8, s);
        alphas[i] = 0.3 * Math.min(1, t * 5) * (1 - t);
      } else {
        q.identity();
        const s = 0.22 + 0.5 * t;
        size.set(s, 0.07, s);
        alphas[i] = 0.6 * (1 - t);
      }
      drops.setMatrixAt(i, m.compose(at, q, size));
    }
    drops.instanceMatrix.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
  }

  // --- The wet street ----------------------------------------------------------
  const patches = Array.from({ length: PATCHES }, () => createWetPatch(group));

  // --- The hit -------------------------------------------------------------------
  function covers(taxi, h, slack) {
    const dx = h.x - taxi.x;
    const dz = h.z - taxi.z;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    return Math.abs(dx * fx + dz * fz) < TAXI_HALF_LEN + slack && Math.abs(dx * fz - dz * fx) < TAXI_HALF_W + slack;
  }

  function smash(h, taxi) {
    const way = taxi.v < 0 ? -1 : 1;
    const dx = Math.cos(taxi.yaw) * way;
    const dz = -Math.sin(taxi.yaw) * way;
    const v = Math.min(Math.abs(taxi.v), 22);
    h.state = 'air';
    h.t = 0;
    h.owed = 0;
    // Up over the roof, a little slower than the car, so the car goes on under it and out of the way,
    // and out toward the road: the shopfront is a unit behind it.
    h.vel.set(dx * (3 + v * 0.55) + h.nx * 2.2, BLOW[0] + v * BLOW[1], dz * (3 + v * 0.55) + h.nz * 2.2);
    h.axis.set(dz + rng.jitter(0.35), rng.jitter(0.3), -dx + rng.jitter(0.35)).normalize();
    h.spin = 9 + v * 0.4;
    h.down = null;
    const spare = patches.find((p) => !p.owner) ?? patches.reduce((a, b) => (a.owner.t > b.owner.t ? a : b));
    if (spare.owner) spare.owner.patch = null;
    spare.start(h);
    h.patch = spare;
    for (const fn of listeners) fn({ x: h.x, z: h.z, dx, dz, v, hydrant: h });
  }

  /** The hydrant bowling along: tumbling, bouncing, then lying on its side where it stops. */
  function tumble(h, dt, groundAt) {
    const { body, vel } = h;
    if (h.state === 'air') {
      vel.y -= 24 * dt;
      body.position.addScaledVector(vel, dt);
      body.quaternion.premultiply(q.setFromAxisAngle(h.axis, h.spin * dt));
      const floor = groundAt(h.x + body.position.x, h.z + body.position.z) - FLOOR;
      // Its middle is half its height up its own axis; its thin way down is its radius.
      dir.copy(UP).applyQuaternion(body.quaternion);
      const low = Math.min(0, dir.y * 0.9 * SCALE) - 0.2 * SCALE * Math.sqrt(1 - Math.min(1, dir.y * dir.y));
      if (body.position.y + low > floor || vel.y > 0) return;
      body.position.y = floor - low;
      if (vel.y < -3) {
        vel.y *= -BOUNCE;
        vel.x *= 0.6;
        vel.z *= 0.6;
        h.spin *= 0.6;
        return;
      }
      h.state = 'down';
      h.downFor = 0;
      h.road = floor < -0.1;
      // On its side, the way it was already pointing.
      dir.y = 0;
      if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
      h.down = new THREE.Quaternion().setFromUnitVectors(at.copy(UP).applyQuaternion(body.quaternion), dir.normalize())
        .multiply(body.quaternion);
      h.rest = floor + 0.22 * SCALE;
      return;
    }
    h.downFor += dt;
    if (body.quaternion.angleTo(h.down) > 0.005) {
      body.quaternion.slerp(h.down, Math.min(1, 12 * dt));
      body.position.y += (h.rest - body.position.y) * Math.min(1, 14 * dt);
      const keep = Math.exp(-5 * dt);
      vel.x *= keep;
      vel.z *= keep;
      body.position.x += vel.x * dt;
      body.position.z += vel.z * dt;
    }
    // Off the road before anyone has driven through it for a whole shift; on the pavement it stays.
    if (h.road && h.downFor > ROAD_LIFE) {
      const k = 1 - (h.downFor - ROAD_LIFE) / FADE;
      body.visible = k > 0;
      body.scale.setScalar(SCALE * Math.max(0.01, k));
      if (k <= 0) h.state = 'gone';
    }
  }

  return {
    group, list, drops,
    entryObjects: list.map((h) => h.entry),
    /** Told `{ x, z, dx, dz, v, hydrant }` on the frame one goes. */
    onSmash(fn) { listeners.push(fn); },
    /** Knock one off by hand, for the tools. */
    smash,
    /** Edit mode's (game/propplace.js): a new one from a plan's entry, and one taken away or put back. */
    add(p) { const h = make(p); markOccluder(h.holder); list.push(h); return h; },
    take(h) { list.splice(list.indexOf(h), 1); unmarkOccluder(h.holder); h.holder.removeFromParent(); },
    put(h) { list.push(h); group.add(h.holder); markOccluder(h.holder); },
    update(dt, taxi, groundAt, dark = 0) {
      // The glow is a floor under the lamps' light and the puddle is unlit, so neither knows it is night:
      // left alone, the puddle is the palest thing on a dark street.
      drops.material.emissive.copy(glow).multiplyScalar(1 - 0.5 * dark);
      const able = taxi && !taxi.crashed && !taxi.staged;
      const live_ = able && Math.abs(taxi.v ?? 0) >= SMASH_V && airborne(taxi) < CLEAR_Y;
      for (const h of list) {
        if (h.state === 'up') {
          if (live_ && covers(taxi, h, HYDRANT_R * 0.7)) smash(h, taxi);
          continue;
        }
        h.t += dt;
        if (h.t < GUSH + DIE) gush(h, dt, able ? taxi : null);
        if (h.state !== 'gone') tumble(h, dt, groundAt);
      }
      stepDrops(dt, groundAt);
      for (const p of patches) p.update(dark);
    },
    /** All bolted back on, and the street dry. */
    restore() {
      for (const h of list) {
        h.state = 'up';
        h.t = 0;
        h.patch = null;
        h.body.visible = true;
        h.body.scale.setScalar(SCALE);
        h.body.position.set(0, FLANGE_H * SCALE, 0);
        h.body.rotation.set(0, h.yaw, 0);
      }
      for (let i = 0; i < MAX_DROPS; i++) { pool[i].life = 0; alphas[i] = 0; drops.setMatrixAt(i, zero); }
      live = 0;
      drops.instanceMatrix.needsUpdate = true;
      geometry.attributes.aAlpha.needsUpdate = true;
      for (const p of patches) p.stop();
    },
  };
}

// The patch, in the kerb's own frame: `n` out from the hydrant to the road, `t` along the kerb. The
// kerb has a row on the pavement and a row on the road at the same `n`, so its face gets wet too and
// neither surface has a triangle floating over the step.
const N_BACK = -2.4;
const N_OUT = 4.4;
const HALF_T = 5;
const ROWS_IN = 7;
const ROWS_OUT = 10;
const COLS = 24;

function createWetPatch(parent) {
  const rows = [];
  for (let k = 0; k <= ROWS_IN; k++) rows.push([N_BACK + (KERB_IN - N_BACK) * (k / ROWS_IN), WET_LIFT]);
  for (let k = 0; k <= ROWS_OUT; k++) rows.push([KERB_IN + 0.02 + (N_OUT - KERB_IN) * (k / ROWS_OUT), WET_LIFT - FLOOR]);
  const count = rows.length * (COLS + 1);
  const position = new Float32Array(count * 3);
  const colors = new Float32Array(count * 4);
  const reach = new Float32Array(count);
  const damp = color('wetTrack');
  const sheen = color('hydrantPuddle');
  const tone = new THREE.Color();
  const pool = new Float32Array(count);   // how much of a puddle stands here, rather than damp
  const index = [];
  let v = 0;
  for (const [n, y] of rows) {
    for (let c = 0; c <= COLS; c++, v++) {
      const t = -HALF_T + (2 * HALF_T * c) / COLS;
      position.set([n, y, t], v * 3);
      colors[v * 4 + 3] = 0;
      // How far out this vertex is, 1 at the edge of a full patch. The water runs along the gutter
      // further than it runs across the road, and the outline wanders.
      const road = n > KERB_IN;
      const gutter = road ? Math.exp(-((n - KERB_IN) ** 2) / 1.2) : 0;
      const a = Math.atan2(t, n);
      const wander = 1 + 0.1 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 7 + 2.3) + 0.05 * Math.sin(a * 11);
      reach[v] = Math.hypot(n / 3.7, t / (3.5 + 1.3 * gutter)) * wander;
      pool[v] = road ? smooth(clamp01(1.25 - Math.hypot((n - KERB_IN - 0.9) / 1.5, t / 3.4) * wander)) : 0;
      if (c < COLS && v < count - COLS - 1) {
        const w = v + COLS + 1;
        // Wound to face up in this frame: +n is x and +t is z.
        index.push(v, v + 1, w, v + 1, w + 1, w);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,   // the skid marks' material, so their program
  }));
  mesh.name = 'hydrant-wet';
  mesh.renderOrder = 1;
  mesh.visible = false;
  parent.add(mesh);
  const patch = {
    mesh, owner: null,
    start(h) {
      patch.owner = h;
      mesh.position.set(h.x, FLOOR, h.z);
      mesh.rotation.y = Math.atan2(-h.nz, h.nx);
      mesh.visible = true;
    },
    stop() { patch.owner = null; mesh.visible = false; },
    update(dark) {
      const h = patch.owner;
      if (!h) return;
      const dry = clamp01((h.t - GUSH - DIE) / DRY);
      if (dry >= 1) { patch.stop(); h.patch = null; return; }
      // Nothing lands for the first second: it is still on its way down.
      const r = (1 - Math.exp(-Math.max(0, h.t - 0.7) / 1.8)) * (1 - 0.35 * dry);
      const depth = 0.58 * (1 - smooth(dry));
      // The gutter fills after the street is wet, and is the first of it to drain.
      const fill = smooth(clamp01((h.t - 2) / 4)) * (1 - smooth(clamp01(dry * 2.5)));
      for (let i = 0; i < count; i++) {
        tone.copy(damp).lerp(sheen, smooth(clamp01((pool[i] - 1 + fill) / 0.3)) * 0.85).multiplyScalar(1 - 0.8 * dark);
        colors[i * 4] = tone.r;
        colors[i * 4 + 1] = tone.g;
        colors[i * 4 + 2] = tone.b;
        colors[i * 4 + 3] = r > 0.01 ? depth * smooth(clamp01((r - reach[i]) / 0.22)) : 0;
      }
      geometry.attributes.color.needsUpdate = true;
    },
  };
  return patch;
}
