import * as THREE from 'three';
import { GARAGE_ROOM } from '../palette.js';
import { MONSTER } from '../geometry/streettaxi.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { FINISH, propMaterial } from '../util/geo.js';

/**
 * Worn out parts coming off in the garage (Tyler, 2026-12-28: "when you return to the shop next, have the parts fall
 * off to the floor and dissolve out. If we can make them look weathered even better").
 *
 * A part marked `shift` in game/upgrades.js is good until the next visit. The taxi rolls onto the lift wearing it,
 * rusted and dull, and the bounce of the lift going up shakes it off: it lands on the floor, comes to rest, and
 * crumbles away as the cards come up. docs/gameplay.md, "Parts that wear out".
 *
 * The rusted ones are copies in the room's space, in place of the taxi's own meshes, which are hidden meanwhile.
 * Space here is the room's: the floor is y = 0 and the lift's middle the origin.
 *
 * Pure of the DOM and the renderer, for tools/probe.mjs.
 */

/** Seconds into the visit: they let go, they start to go, they are gone. */
export const FALL = Object.freeze({ at: 1.28, crumble: 2.75, gone: 3.75 });

const G = 20;
const STEP = 1 / 240;
const BOUNCE = 0.36;
const BOUNCE_MIN = 1.2;
const GRIP = 0.45;
/**
 * A wheel on its edge is leant on until it lies down, and one that is nearly flat is slowed: left alone, one in
 * seven was still up on its tread when its time came, and most were still rocking.
 */
const LEAN = 30;
const SETTLE = 10;
/** Every mesh of the three that wear out: five of the wheels', three of the glove's, and the ram bar. */
const POOL = 9;
/** The walls and how near the front of the stage they may come to rest, room units. */
const WITHIN = Object.freeze({ x0: -6.6, x1: 6, z0: -4.6, z1: 6 });

const RUST = new THREE.Color(GARAGE_ROOM.rust);
const RUST_DARK = new THREE.Color(GARAGE_ROOM.rustDark);
const DIRT = new THREE.Color(GARAGE_ROOM.dirt);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const u = clamp01((v - a) / (b - a)); return u * u * (3 - 2 * u); };
/** Blotches: smooth noise about 0, by place, so corners that share one agree. */
const blotch = (x, y, z) => (Math.sin(x * 5.3 + 1.7 * Math.sin(z * 4.1 + 0.6)) + Math.sin(y * 6.1 + 1.9 * Math.sin(x * 3.7 + 2.1))
  + Math.sin(z * 5.7 + 1.6 * Math.sin(y * 4.3 + 4.2))) / 3;

/** `color` of a surface at `(x, y, z)`, left out in the rain for a shift: `out` is written and answered. */
export function weathered(color, x, y, z, out = new THREE.Color()) {
  const { r, g, b } = color;
  const grey = r * 0.3 + g * 0.59 + b * 0.11;
  // Bleached first, then rust over it in patches with a darker heart, then road dirt in the speckle between.
  out.setRGB(r + (grey - r) * 0.45, g + (grey - g) * 0.45, b + (grey - b) * 0.45).multiplyScalar(0.72);
  const n = blotch(x, y, z);
  // Rubber does not rust. It goes grey, and keeps the dirt.
  const rubber = grey < 0.12 && Math.max(r, g, b) - Math.min(r, g, b) < 0.02;
  if (rubber) return out.setRGB(0.075, 0.072, 0.07).lerp(DIRT, 0.5 * smooth(0.02, 0.4, blotch(z * 1.6 + 5, x * 1.6, y * 1.6 + 2)));
  const rust = smooth(-0.12, 0.22, n);
  out.lerp(RUST, rust * 0.88);
  out.lerp(RUST_DARK, smooth(0.3, 0.6, n) * 0.75);
  return out.lerp(DIRT, 0.3 * smooth(0, 0.45, blotch(z * 2.3 + 5, x * 2.3, y * 2.3 + 2)));
}

/** A copy of a part's geometry, rusted. Its shine goes with the paint. */
function rusted(geometry) {
  const out = geometry.clone();
  const p = out.attributes.position;
  const c = out.attributes.color;
  const from = new THREE.Color();
  const to = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    from.setRGB(c.getX(i), c.getY(i), c.getZ(i));
    weathered(from, p.getX(i), p.getY(i), p.getZ(i), to);
    c.setXYZ(i, to.r, to.g, to.b);
  }
  if (out.attributes.aFinish) out.attributes.aFinish.array.fill(FINISH.MATTE);
  return out;
}

/** Which of a part's meshes fall as one, by the name of the one that is the body; `null` just goes in the dust. */
const BODIES = {
  'taxi-part-glove-spring': 'taxi-part-glove-fist',
  'taxi-part-monster-frame': null,
};

/**
 * @param group  the drawn taxi
 * @param room   the room's group, which the copies hang in
 * @param onHit  (at, speed) => void, something landing
 * @param onCrumb (at) => void, a flake off one that is going
 */
export function createPartFall({ group, room, rand = Math.random, onHit = () => {}, onCrumb = () => {} }) {
  const material = propMaterial({ smooth: true });
  // Dissolved in a grain, so it writes depth and wants no sorting: the cruiser's way out (sim/police.js).
  material.alphaHash = true;
  material.userData.snow = false;
  const stub = new THREE.BoxGeometry(0.001, 0.001, 0.001);
  stub.setAttribute('color', new THREE.BufferAttribute(new Float32Array(stub.attributes.position.count * 3), 3));
  const pool = Array.from({ length: POOL }, (_, i) => {
    const m = new THREE.Mesh(stub, material);
    m.name = `garage-room-worn-${i}`;
    m.castShadow = m.receiveShadow = true;
    m.userData.dynamicShadow = true;
    m.visible = false;
    m.frustumCulled = false;
    room.add(m);
    return m;
  });
  let pieces = [];     // `{ mesh, from, was, body }`: a copy, and the taxi's own mesh it stands in for
  let bodies = [];
  let clock = 0;
  let crumbs = 0;
  let falling = false;

  const inverse = new THREE.Matrix4();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const r = new THREE.Vector3();
  const u = new THREE.Vector3();
  const arm = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const push = new THREE.Vector3();

  /** Each copy where the taxi has the mesh it stands in for. */
  function follow() {
    group.updateMatrixWorld(true);
    inverse.copy(room.matrixWorld).invert();
    for (const { mesh, from } of pieces) m4.multiplyMatrices(inverse, from.matrixWorld).decompose(mesh.position, mesh.quaternion, mesh.scale);
  }

  /** The taxi's `ids`, rusted. Call it with them fitted, and the car where it will be drawn. */
  function load(ids) {
    clear();
    room.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!o.isMesh || !o.visible || !ids.some((id) => o.name.startsWith(`taxi-part-${id}`)) || pieces.length >= POOL) return;
      const mesh = pool[pieces.length];
      mesh.geometry = rusted(o.geometry);
      mesh.visible = true;
      pieces.push({ mesh, from: o });
    });
    // After the walk, which goes by what is showing.
    for (const { from } of pieces) from.visible = false;
    material.opacity = 1;
    clock = 0;
    falling = false;
    follow();
    return pieces.length > 0;
  }

  /** The taxi has let go of them. */
  function release() {
    falling = true;
    const gone = pieces.filter(({ from }) => BODIES[from.name] === null);
    for (const { mesh } of gone) { onHit(mesh.position, 3); mesh.visible = false; }
    pieces = pieces.filter((p) => !gone.includes(p));
    const lead = pieces.filter(({ from }) => !BODIES[from.name]);
    bodies = lead.map((piece) => {
      const all = [piece, ...pieces.filter(({ from }) => BODIES[from.name] === piece.from.name)];
      const wheel = piece.from.name.includes('monster');
      // Points of it that can touch the floor, about the middle of them, in the body's own turn.
      const turn = piece.mesh.quaternion.clone();
      const back = turn.clone().invert();
      const at = piece.mesh.position.clone();
      let points = [];
      if (wheel) {
        const [R, h] = [MONSTER.r * TAXI_SCALE, MONSTER.tread * 0.5 * TAXI_SCALE];
        for (let k = 0; k < 14; k++) for (const s of [-1, 1]) points.push(new THREE.Vector3(Math.cos((k / 14) * Math.PI * 2) * R, Math.sin((k / 14) * Math.PI * 2) * R, s * h));
      } else {
        const box = new THREE.Box3();
        for (const { mesh } of all) {
          const p = mesh.geometry.attributes.position;
          for (let i = 0; i < p.count; i++) box.expandByPoint(r.fromBufferAttribute(p, i).multiply(mesh.scale).applyQuaternion(mesh.quaternion).add(mesh.position).sub(at).applyQuaternion(back));
        }
        box.getCenter(r);
        box.getSize(scale);
        // Pinched to a blunt point at both ends, so a long one falls over instead of standing on its nose.
        const long = scale.x >= Math.max(scale.y, scale.z) ? 'x' : scale.y >= scale.z ? 'y' : 'z';
        for (let k = 0; k < 16; k++) {
          const s = k & 8 ? 0.12 : 0.44;
          const point = new THREE.Vector3(k & 1 ? s : -s, k & 2 ? s : -s, k & 4 ? s : -s);
          point[long] = Math.sign(point[long]) * (k & 8 ? 0.5 : 0.26);
          points.push(point.multiply(scale));
        }
        at.add(r.applyQuaternion(turn));
      }
      const half = points.reduce((v, p) => v.set(Math.max(v.x, p.x), Math.max(v.y, p.y), Math.max(v.z, p.z)), new THREE.Vector3(0.05, 0.05, 0.05));
      const { x, y, z } = half;
      const inv = new THREE.Vector3(3 / (y * y + z * z), 3 / (x * x + z * z), 3 / (x * x + y * y));
      // Off the car: out of its own side, and over that way as it goes.
      const out = new THREE.Vector3(at.x, 0, at.z).normalize();
      const side = wheel ? new THREE.Vector3(0, 0, 1).applyQuaternion(turn).setY(0).normalize() : out.clone();
      if (side.dot(out) < 0) side.negate();
      const v = side.multiplyScalar(wheel ? 1.5 + 0.9 * rand() : 1 + 0.8 * rand()).addScaledVector(out, 0.5 * rand());
      v.y = 1.6 + 1.4 * rand();
      // A wheel tips back toward the car as it goes, so it lies with its rusty face up.
      const w = new THREE.Vector3(v.z, 0, -v.x).multiplyScalar(wheel ? -1.1 - 0.8 * rand() : 1.4);
      w.y = (rand() - 0.5) * 3;
      return {
        p: at, q: turn, v, w, inv, points, thud: 0, wheel: wheel ? (piece.from.name.endsWith('left') ? -1 : 1) : 0, reach: wheel ? MONSTER.r * TAXI_SCALE : (x + z) / 2,
        parts: all.map(({ mesh }) => ({ mesh, at: mesh.position.clone().sub(at).applyQuaternion(back), q: back.clone().multiply(mesh.quaternion) })),
      };
    });
  }

  /** The body's own answer to a twist `t`, in the room's axes. */
  const spin = (b, t) => t.applyQuaternion(q.copy(b.q).invert()).multiply(b.inv).applyQuaternion(b.q);
  function solve(b, dt) {
    b.thud -= dt;
    b.v.y -= G * dt;
    b.p.addScaledVector(b.v, dt);
    const turn = b.w.length();
    if (turn > 1e-5) b.q.premultiply(q.setFromAxisAngle(u.copy(b.w).divideScalar(turn), turn * dt)).normalize();
    let touching = false;
    for (const point of b.points) {
      r.copy(point).applyQuaternion(b.q);
      const under = -(b.p.y + r.y);
      if (under < 0) continue;
      touching = true;
      b.p.y += under * 0.2;
      u.crossVectors(b.w, r).add(b.v);
      if (u.y >= 0) continue;
      const hit = -u.y;
      if (hit > 1.8 && b.thud <= 0) { b.thud = 0.14; onHit(b.p, hit); }
      const give = 1 + spin(b, arm.crossVectors(r, up)).cross(r).y;
      const n = (hit * (1 + (hit > BOUNCE_MIN ? BOUNCE : 0))) / give;
      const slide = Math.hypot(u.x, u.z);
      const rub = slide > 1e-4 ? Math.min(GRIP * n, slide / give) / slide : 0;
      push.set(-u.x * rub, n, -u.z * rub);
      b.v.add(push);
      b.w.add(spin(b, arm.crossVectors(r, push)));
    }
    if (touching) {
      const face = arm.set(0, 0, b.wheel).applyQuaternion(b.q);
      const flat = Math.abs(face.y);
      const slow = Math.exp(-dt * (b.wheel && flat > 0.8 ? SETTLE : 2.5));
      b.w.multiplyScalar(slow);
      b.v.x *= slow;
      b.v.z *= slow;
      if (b.wheel && flat < 0.8) b.w.addScaledVector(u.crossVectors(face, up), LEAN * (face.y < -0.3 ? -1 : 1) * dt);
    }
    for (const [axis, lo, hi] of [['x', WITHIN.x0, WITHIN.x1], ['z', WITHIN.z0, WITHIN.z1]]) {
      if ((b.p[axis] < lo && b.v[axis] < 0) || (b.p[axis] > hi && b.v[axis] > 0)) b.v[axis] *= -0.4;
    }
  }

  /** Eased off whatever it is lying through. */
  function apart(b, dt) {
    for (const o of bodies) {
      if (o === b) continue;
      const [x, z] = [b.p.x - o.p.x, b.p.z - o.p.z];
      const d = Math.hypot(x, z) || 1;
      const gap = b.reach + o.reach - d;
      if (gap <= 0 || Math.abs(b.p.y - o.p.y) > 1) continue;
      b.v.x += (x / d) * gap * 26 * dt;
      b.v.z += (z / d) * gap * 26 * dt;
    }
  }

  function update(dt) {
    if (!pieces.length) return;
    if (!falling) { follow(); return; }
    const was = clock;
    clock += dt;
    if (clock >= FALL.gone - FALL.at) { clear(); return; }
    for (const b of bodies) {
      apart(b, dt);
      for (let t = 0; t < dt - 1e-9; t += STEP) solve(b, Math.min(STEP, dt - t));
      for (const { mesh, at, q: turn } of b.parts) {
        mesh.position.copy(at).applyQuaternion(b.q).add(b.p);
        mesh.quaternion.copy(b.q).multiply(turn);
      }
    }
    const go = clamp01((clock - (FALL.crumble - FALL.at)) / (FALL.gone - FALL.crumble));
    material.opacity = 1 - go;
    if (go <= 0 || go > 0.85) return;
    crumbs += (clock - was) * 40;
    for (; crumbs >= 1; crumbs--) {
      const b = bodies[Math.floor(rand() * bodies.length)];
      if (b) onCrumb(r.copy(b.points[Math.floor(rand() * b.points.length)]).multiplyScalar(Math.sqrt(rand())).applyQuaternion(b.q).add(b.p));
    }
  }

  /** All of them off the floor, however far they had got. The taxi's own are for whoever fits its parts to show. */
  function clear() {
    for (const { mesh } of pieces) { mesh.geometry.dispose(); mesh.geometry = stub; mesh.visible = false; }
    for (const m of pool) { m.geometry = stub; m.visible = false; }
    pieces = [];
    bodies = [];
    falling = false;
  }

  return { load, release, update, clear, pool, active: () => pieces.length > 0, state: () => ({ falling, clock, opacity: material.opacity, bodies: bodies.map((b) => ({ p: b.p.clone(), q: b.q.clone(), v: b.v.length(), wheel: b.wheel })) }) };
}
