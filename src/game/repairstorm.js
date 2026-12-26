import * as THREE from 'three';
import { GARAGE_ROOM } from '../palette.js';
import { LUMPS, createRepairStorm } from '../geometry/repairstorm.js';
import { ROOM_VIEW } from '../geometry/garageroom.js';

/**
 * The repair on the garage's lift: the taxi whirls up into a cloud of dust, tools fly out of it, and it comes
 * round out of the cloud mended (Tyler, 2026-12-26: "bring back the amazing repair effect"). The meshes are
 * geometry/repairstorm.js, and game/garageroom.js plays it. The native app runs the same numbers
 * (native/RocketRides/Game/RepairStorm.swift).
 *
 * `stormAt(t)` says what it looks like `t` seconds in, so it can be cut short anywhere: `cut()` blows away
 * whatever cloud there is. Only the thrown tools and the swirl of the dust keep anything of their own.
 * No sparks: the street's are sized for a car 30 px long, and this close they were white bricks.
 */

/** Seconds winding up, going round flat out, and easing down onto the resting angle; the mending is hidden at `mend`. */
export const STORM = { up: 0.4, hold: 1.35, down: 1.25, mend: 1, laps: 8 };
export const STORM_TIME = STORM.up + STORM.hold + STORM.down;
/** Over this much blur the taxi itself is not drawn: at eight laps in three seconds it would only flicker. */
const HIDES = 0.55;
const CLEARS = 0.4;       // seconds the cloud takes to blow away when it is cut short
const EVERY = 0.095;      // seconds between one tool out of the cloud and the next
const GRAVITY = 12.5;
/** Which way each tool goes, across the picture: never away from the camera, where it would not be seen. */
const SIDES = [-1, 0.55, -0.35, 1, 0.1, -0.75, 0.8];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const outBack = (u) => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2;
const fract = (x) => x - Math.floor(x);

/** The turn of the lift `t` seconds in, as a share of the whole way round it goes, and its speed as a share of flat out. */
export function whirlAt(t) {
  const { up, hold, down } = STORM;
  const left = Math.max(0, 1 - Math.max(0, t - up - hold) / down);
  const gone = t < up ? (t * t) / (2 * up) : up / 2 + Math.min(hold, t - up) + (down / 3) * (1 - left ** 3);
  return { turn: gone / (up / 2 + hold + down / 3), speed: t < up ? t / up : left * left };
}
/** How thick the cloud is, how far it has blown out, and how much of the taxi is a smear. */
export function stormAt(t) {
  const d = Math.max(0, t - STORM.up - STORM.hold);
  const out = clamp((d - 0.02) / 0.8, 0, 1);
  return {
    cloud: out === 1 ? 0 : outBack(clamp((t - 0.16) / 0.4, 0, 1)),
    out,
    blur: clamp((whirlAt(t).speed - 0.32) / 0.3, 0, 1),
  };
}

/** Where each lump of the cloud goes round. */
const BITS = Array.from({ length: LUMPS }, (_, i) => {
  const q = (n) => fract(Math.sin(i * 12.9 + n * 78.2) * 43758.5);
  const y = -0.35 + (2.75 * i) / LUMPS;
  return {
    a: i * 2.39996, y,
    r: (1.05 + 1.15 * Math.sqrt(q(1))) * (1 - (0.34 * Math.max(0, y - 1)) / 1.4),
    size: 0.42 + 0.34 * q(2), phase: q(3) * 7, speed: 6 + 5 * q(4), late: q(5), tilt: (q(6) - 0.5) * 1.2,
  };
});

export function createStorm({ rand }) {
  const parts = createRepairStorm();
  const { group, paint, trim, halo, haloTrim, lumps, depth, lines, tools } = parts;
  const now = { cloud: 0, out: 0, blur: 0 };
  let speed = 0;
  let cutting = 0;       // how far `out` was when it was cut short, and 0 while it is not
  let clock = 0;
  let next = 0;
  let turn = 0;
  const angle = BITS.map((b) => b.a);
  const spin = lines.map(() => 0);
  const flying = tools.map(() => ({ t: 9, life: 1, v: new THREE.Vector3(), w: new THREE.Vector3() }));

  const drawn = BITS.map(() => ({ m: new THREE.Matrix4(), tint: new THREE.Color(), z: 0 }));
  const [top, foot] = [GARAGE_ROOM.stormTop, GARAGE_ROOM.stormFoot].map((hex) => new THREE.Color(hex));
  const at = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const face = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 0, 1);

  function fling(h) {
    const i = turn % tools.length;
    const o = flying[i];
    if (o.t < o.life) return;
    const a = 0.54 + SIDES[turn % SIDES.length] * 1.35;
    turn += 1;
    const [x, z] = [Math.sin(a), Math.cos(a)];
    const { mesh } = tools[i];
    mesh.position.set(x * 1.5, h + 1.3 + rand() * 0.7, z * 1.5);
    mesh.rotation.set(0, 0, 0);
    // Outward, and off along the way the taxi is turning.
    o.v.set(x * (2.3 + rand()) + z * 1.1, 4.4 + rand() * 1.6, z * 1.6 - x * 1.1);
    o.w.set((rand() - 0.5) * 18, (rand() - 0.5) * 18, 7 + (rand() - 0.5) * 10);
    o.t = 0;
    o.life = 0.78 + rand() * 0.16;
  }
  function fly(dt) {
    tools.forEach(({ mesh, size }, i) => {
      const o = flying[i];
      if (o.t < o.life) {
        o.t += dt;
        o.v.y -= GRAVITY * dt;
        mesh.position.addScaledVector(o.v, dt);
        mesh.rotation.x += o.w.x * dt;
        mesh.rotation.y += o.w.y * dt;
        mesh.rotation.z += o.w.z * dt;
        const p = o.t / o.life;
        mesh.scale.setScalar(size * Math.max(0.001, Math.min(1, p * 6, (1 - p) * 5)));
      }
      mesh.visible = o.t < o.life;
    });
  }

  return {
    parts,
    /** It is `t` seconds in, with the taxi turning at `rate` radians a second. */
    show(t, rate) {
      Object.assign(now, stormAt(t));
      speed = rate;
      cutting = 0;
    },
    /** Blow away what there is of it. `puff` starts from a whole cloud: all there is with motion turned down. */
    cut(puff = false) {
      if (puff) Object.assign(now, { cloud: 1, out: 0 });
      now.blur = 0;
      speed = 4;
      cutting = now.cloud > 0 ? CLEARS : 0;
    },
    /** Nothing left in the air. */
    clear() {
      Object.assign(now, { cloud: 0, out: 0, blur: 0 });
      cutting = 0;
      for (const o of flying) o.t = o.life;
    },
    hidesTaxi: () => now.blur > HIDES,
    /** After the room has moved: `h` is the lift's height, `camera` the way it is turned, and `coat` the taxi's color. */
    update(dt, { h, camera, coat }) {
      if (cutting > 0) {
        now.out += (dt / cutting) * (1 - now.out);
        cutting -= dt;
        if (cutting <= 0) Object.assign(now, { cloud: 0, out: 0 });
      }
      clock += dt;
      // Dust and lines go the taxi's way round at their own pace, until it slows below that; then they slow with it.
      const pace = Math.min(1, speed / 8);

      const seen = Math.min(1, now.blur * 1.6);
      [paint, trim, halo, haloTrim].forEach((m, i) => {
        m.visible = seen > 0.001;
        m.material.opacity = seen;
        // The two layers slide over each other, which is what keeps the streaks alive.
        m.rotation.set(0.05 * Math.sin(clock * 21), m.rotation.y + dt * pace * (i < 2 ? 5.2 : 8.4), 0.05 * Math.cos(clock * 17));
        m.position.y = h + 0.06 * Math.sin(clock * 33);
      });
      paint.material.color.set(coat);
      halo.material.color.set(coat);

      lumps.visible = now.cloud > 0.001;
      depth.visible = lumps.visible;
      if (lumps.visible) {
        const wide = Math.max(0.001, now.cloud * (1 - now.out));
        depth.position.set(0, h + 1.05, 0);
        depth.scale.set(1.95 * wide, 1.5 * wide, 1.95 * wide);
        face.copy(camera);
        BITS.forEach((b, i) => {
          angle[i] -= Math.min(b.speed, speed) * dt;
          const o = now.out;
          const r = b.r * (0.35 + 0.65 * Math.min(1, now.cloud)) * (1 + 0.5 * o) + 0.16 * Math.sin(clock * 11 + b.phase);
          const size = b.size * now.cloud * (0.86 + 0.24 * Math.sin(clock * 14 + b.phase * 3)) * Math.max(0, 1 - Math.max(0, o * 1.5 - 0.5 * b.late));
          const d = drawn[i];
          at.set(Math.cos(angle[i]) * r, h + b.y + 0.13 * Math.sin(clock * 9 + b.phase) + o * 0.5, Math.sin(angle[i]) * r);
          d.z = at.dot(ROOM_VIEW);
          d.tint.copy(foot).lerp(top, clamp((at.y - h + 0.3) / 1.9, 0, 1));
          tilt.setFromAxisAngle(axis, b.tilt + 0.25 * Math.sin(clock * 5 + b.phase)).premultiply(face);
          d.m.compose(at, tilt, scale.setScalar(Math.max(0.0001, size * 1.3)));
        });
        // Far to near, since they are seen through.
        drawn.sort((a, b) => a.z - b.z);
        drawn.forEach((d, i) => { lumps.setMatrixAt(i, d.m); lumps.setColorAt(i, d.tint); });
        lumps.instanceMatrix.needsUpdate = true;
        lumps.instanceColor.needsUpdate = true;
      }
      lines.forEach((m, i) => {
        spin[i] += Math.min(13 + i * 2.5, speed) * dt;
        m.rotation.y = spin[i];
        m.position.y = h;
        m.material.opacity = 0.55 * Math.min(1, now.cloud) * (1 - now.out);
        m.visible = m.material.opacity > 0.01;
      });
      if (now.cloud > 0.6 && now.out < 0.15 && !cutting) {
        next -= dt;
        if (next <= 0) { next = EVERY; fling(h); }
      }
      fly(dt);
    },
    group,
    state: () => ({ ...now, speed, cutting, flying: flying.filter((o) => o.t < o.life).length }),
  };
}
