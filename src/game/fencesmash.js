import * as THREE from 'three';
import { bakeColor, hash01, propMaterial } from '../util/geo.js';
import { color as paletteColor } from '../palette.js';
import { markOccluder, unmarkOccluder } from './ssao.js';
import { BIG_HITS } from './bighits.js';

// The wooden fences the taxi drives through (city/fences.js says where they stand and why).
//
// **Every board is itself.** A run of fence is one InstancedMesh of a unit box: posts, rails, boards,
// the stubs a snapped board leaves in the ground, and a pocket of splinters. So the board that flies is
// the board that was standing there, the gap is exactly the shape of what went through it, and nothing
// is swapped or built on the frame of the hit. One draw call a run, standing or flat.
//
// What is hit flies. What stood next to it is wrenched over and stays up, leaning the way the car went,
// which is what keeps the hole from being a clean cut-out. Boards come down flat and stay where they
// fall for the rest of the run, like the hole does; ones that land in the road shrink away, so nobody
// drives over litter for five minutes. Play again puts it all back (`restore`).
//
// It costs the taxi nothing: no speed, no HP (the post box's terms, game/streetprops.js). A fence that
// slowed the car down would be a wall you learn to go round.

// Chunky on purpose. The graveyard's first fence was thin pickets a few pixels apart and shimmered at
// play zoom (`FENCE_MODE` in city/graveyard.js); a board here is 4 px across on a 1x screen.
const BOARD_W = 0.5;
const BOARD_PITCH = 0.6;
const BOARD_H = 1.5;
const BOARD_T = 0.09;
const RAIL_H = 0.15;
const RAIL_T = 0.09;
const RAIL_Y = [0.42, 1.14];
const POST_W = 0.2;
const POST_H = 1.62;
/** Boards between posts, about: the run is divided evenly. */
const BAY = 4;
const SPLINTERS = 36;
const SPLINTERS_PER_BOARD = 6;

/** The drawn taxi's half-length and half-width (streetprops' own), and a touch over. */
const TAXI_HALF_LEN = 2.0;
const TAXI_HALF_W = 1.0;
const REACH = 0.18;
/** Below this, u/s, the car is nosing up to it and it stands. */
const SMASH_V = 1;
/** Higher off the ground than this it goes over the top. */
const CLEAR_Y = 1.5;
/** How far along the run past the hole a board is wrenched rather than thrown. */
const WRENCH = 1.35;

const GRAVITY = 24;
const BOUNCE = 0.3;
const BOUNCE_KEEP = 0.55;
const REST_VY = 2.2;
const SLIDE_FRICTION = 14;
const SNAP_CHANCE = 0.45;
const ROAD_LIFE = 5;
const SPLINTER_LIFE = 2.6;
const FADE = 0.7;
// The wrenched boards' spring: under-damped, so they shudder and settle.
const LEAN_K = 160;
const LEAN_C = 9;

// How boards, frame and splinters go up. The big hits (game/bighits.js) put them over the car rather than
// round it: 16 u/s against `GRAVITY` is 5.3 units. As many pieces as before, thrown harder.
const THROWS = BIG_HITS ? {
  ahead: { carry: [1.1, 1.5], up: [9, 16], out: [0.5, 4], spin: [9, 20] },
  aside: { carry: [0.3, 0.8], up: [7, 13], out: [5, 11], spin: [9, 20] },
  frame: { carry: [0.5, 1], up: [4, 9], side: 3, spin: [5, 12] },
  splinter: { carry: [0.15, 0.9], up: [6, 16], side: 7, spin: [10, 22] },
} : {
  ahead: { carry: [1.1, 1.4], up: [6, 11], out: [0.5, 3], spin: [6, 15] },
  aside: { carry: [0.3, 0.8], up: [4, 9], out: [4, 8], spin: [6, 15] },
  frame: { carry: [0.4, 0.8], up: [2, 5], side: 1.8, spin: [3, 8] },
  splinter: { carry: [0.15, 0.8], up: [3, 10], side: 5, spin: [10, 22] },
};

const between = (a, b) => a + Math.random() * (b - a);

/**
 * Build the fences of `plan` (`planFences`).
 *
 * `update(dt, taxi, groundAt)` steps what is moving. `groundAt(x, z)` is the surface a board comes to
 * rest on, 0-ish on the road and the kerb's height off it.
 */
export function createFences(plan, { roadY = 0, airborne = () => 0 } = {}) {
  const group = new THREE.Group();
  group.name = 'fences';
  const material = propMaterial();
  const listeners = [];
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const qSpin = new THREE.Quaternion();
  const qFlat = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const euler = new THREE.Euler();
  const wood = paletteColor('fenceWood');
  const frame = paletteColor('fenceFrame');

  const runs = plan.map((f) => build(f));

  function build(f) {
    const len = Math.hypot(f.x1 - f.x0, f.z1 - f.z0);
    const tx = (f.x1 - f.x0) / len;
    const tz = (f.z1 - f.z0) / len;
    const yaw = Math.atan2(-tz, tx);
    const cx = (f.x0 + f.x1) / 2;
    const cz = (f.z0 + f.z1) / 2;
    // The boards hang on the side the camera sees (+X+Z); the posts and rails are behind them.
    const nx = Math.abs(tz) > 0.5 ? 1 : 0;
    const nz = nx ? 0 : 1;
    const pieces = [];
    const add = (kind, s, y, w, h, d, out, col, tilt = 0) => pieces.push({
      kind, s, w, h, d, col,
      home: new THREE.Vector3(tx * s + nx * out, y, tz * s + nz * out),
      rest: new THREE.Quaternion().setFromEuler(euler.set(0, yaw, tilt, 'YXZ')),
    });
    // Every tone and height off a hash of where the piece stands: weathered, and the same each load.
    const h01 = (s, k) => hash01(f.x0 + tx * s + k * 3.7, f.z0 + tz * s - k * 1.9);
    const tone = (base, s, k) => base.clone().offsetHSL((h01(s, k) - 0.5) * 0.016, 0, (h01(s, k + 1) - 0.5) * 0.09);

    const n = Math.max(3, Math.round(len / BOARD_PITCH));
    const pitch = len / n;
    const bays = Math.max(1, Math.round(n / BAY));
    const bay = len / bays;
    for (let k = 0; k <= bays; k++) {
      const s = -len / 2 + Math.min(len - POST_W / 2, Math.max(POST_W / 2, bay * k));
      add('post', s, POST_H / 2, POST_W, POST_H, POST_W, -(POST_W + BOARD_T) / 2 - 0.01, tone(frame, s, 5));
    }
    // Two lengths of rail to a bay, so one taxi does not take a whole bay's with it.
    for (let k = 0; k < bays * 2; k++) {
      const s = -len / 2 + (bay / 2) * (k + 0.5);
      for (const [r, y] of RAIL_Y.entries()) {
        add('rail', s, y, bay / 2, RAIL_H, RAIL_T, -(RAIL_T + BOARD_T) / 2, tone(frame, s, 7 + r));
      }
    }
    for (let k = 0; k < n; k++) {
      const s = -len / 2 + pitch * (k + 0.5);
      const h = BOARD_H + (h01(s, 2) - 0.5) * 0.14;
      add('board', s, h / 2, Math.min(BOARD_W, pitch - 0.08), h, BOARD_T, 0, tone(wood, s, 3), (h01(s, 4) - 0.5) * 0.05);
    }
    const solid = pieces.length;
    for (const p of pieces.slice()) if (p.kind === 'board') add('stub', p.s, 0, p.w, 0, p.d, 0, p.col);
    for (let k = 0; k < SPLINTERS; k++) add('splinter', 0, 0, 0.1, 0.1, 0.1, 0, k % 3 ? wood : frame);

    const geometry = bakeColor(new THREE.BoxGeometry(1, 1, 1), new THREE.Color(0xffffff));
    const mesh = new THREE.InstancedMesh(geometry, material, pieces.length);
    mesh.name = `fence-${f.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Its own sphere, wide enough for a board thrown at the Loco top: three would latch one off the
    // standing fence and cull the run while its boards were still in the air (CLAUDE.md, box trucks).
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), len / 2 + 16);
    const holder = new THREE.Group();
    holder.name = 'fence-run';
    holder.position.set(cx, f.y, cz);
    holder.add(mesh);
    group.add(holder);

    const run = { ...f, cx, cz, len, tx, tz, mesh, holder, pieces, solid, hit: false, moving: new Set(), nextSplinter: 0 };
    pieces.forEach((p, i) => {
      Object.assign(p, {
        i, state: 'up', pos: p.home.clone(), q: p.rest.clone(), vel: new THREE.Vector3(),
        axis: new THREE.Vector3(1, 0, 0), spin: 0, age: 0, life: Infinity,
        lean: 0, leanV: 0, leanTo: 0, size: new THREE.Vector3(p.w, p.h, p.d),
      });
      mesh.setColorAt(i, p.col);
    });
    rebuild(run);
    return run;
  }

  /** Every piece back where it was put up, and the spare ones out of sight. */
  function rebuild(run) {
    for (const p of run.pieces) {
      p.state = p.i < run.solid ? 'up' : 'off';
      p.pos.copy(p.home);
      p.q.copy(p.rest);
      p.size.set(p.w, p.h, p.d);
      p.lean = p.leanV = p.leanTo = 0;
      write(run, p);
    }
    run.moving.clear();
    run.hit = false;
    run.mesh.instanceMatrix.needsUpdate = true;
  }

  function write(run, p, k = 1) {
    if (p.state === 'off') run.mesh.setMatrixAt(p.i, zero);
    else run.mesh.setMatrixAt(p.i, m.compose(p.pos, p.q, scale.copy(p.size).multiplyScalar(k)));
  }

  function throwPiece(run, p, { dx, dz, v }, { carry, up, side, spin, life = Infinity }) {
    p.state = 'air';
    p.age = 0;
    p.life = life;
    const ahead = v * between(...carry);
    const out = Array.isArray(side) ? between(...side) : between(-side, side);
    p.vel.set(dx * ahead - dz * out, between(...up), dz * ahead + dx * out);
    // End over end the way the car is going, with some twist in it: up × travel is the axis a board
    // hit low goes over about.
    p.axis.set(dz + between(-0.4, 0.4), between(-0.5, 0.5), -dx + between(-0.4, 0.4)).normalize();
    p.spin = between(...spin);
    run.moving.add(p);
  }

  /** Snap a board: its top goes, and a ragged stub stays in the ground. */
  function snap(run, p) {
    const stub = run.pieces[run.solid + run.pieces.slice(0, run.solid).filter((q) => q.kind === 'board').indexOf(p)];
    const left = p.h * between(0.16, 0.42);
    stub.state = 'stub';
    stub.size.set(p.w, left, p.d);
    stub.pos.copy(p.home).setY(left / 2);
    stub.q.copy(p.rest);
    write(run, stub);
    p.size.y = p.h - left;
    p.pos.y = left + p.size.y / 2;
  }

  function splinter(run, from, travel) {
    const first = run.pieces.length - SPLINTERS;
    for (let k = 0; k < SPLINTERS_PER_BOARD; k++) {
      const p = run.pieces[first + run.nextSplinter];
      run.nextSplinter = (run.nextSplinter + 1) % SPLINTERS;
      p.size.set(between(0.07, 0.13), between(0.25, 0.55), 0.06);
      p.pos.copy(from.home).setY(between(0.3, 1.1));
      p.q.setFromEuler(euler.set(between(0, 6), between(0, 6), between(0, 6), 'XYZ'));
      throwPiece(run, p, travel, { ...THROWS.splinter, life: SPLINTER_LIFE + Math.random() });
    }
  }

  function check(run, taxi) {
    const v = Math.abs(taxi.v ?? 0);
    const dx = taxi.x - run.cx;
    const dz = taxi.z - run.cz;
    if (v < SMASH_V || Math.hypot(dx, dz) > run.len / 2 + 3) return;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    // The way it is moving: backwards out through a fence throws the boards backwards.
    const way = taxi.v < 0 ? -1 : 1;
    const travel = { dx: fx * way, dz: fz * way, v: Math.min(v, 22) };
    const struck = [];
    for (const p of run.pieces) {
      if (p.i >= run.solid) break;
      if (p.state !== 'up') continue;
      const px = p.home.x - dx;
      const pz = p.home.z - dz;
      // A rail is as long as half a bay: taken by its nearest point rather than its middle.
      const half = p.kind === 'rail' ? p.w / 2 : 0;
      const hits = [-half, 0, half].some((o) => Math.abs((px + run.tx * o) * fx + (pz + run.tz * o) * fz) < TAXI_HALF_LEN + REACH
        && Math.abs((px + run.tx * o) * fz - (pz + run.tz * o) * fx) < TAXI_HALF_W + REACH);
      if (hits) struck.push(p);
    }
    if (!struck.length) return;
    for (const p of struck) {
      if (p.kind === 'board') {
        if (Math.random() < SNAP_CHANCE) snap(run, p);
        splinter(run, p, travel);
        // Off the bumper and faster than it, or out to whichever side it was struck on: thrown at the
        // car's own speed they hung about its doors, passing through the body all the way across.
        const off = (p.home.x - dx) * -travel.dz + (p.home.z - dz) * travel.dx;
        const out = Math.sign(off) || 1;
        const way = Math.random() < 0.5 ? THROWS.ahead : THROWS.aside;
        throwPiece(run, p, travel, { ...way, side: [out * way.out[0], out * way.out[1]] });
      } else {
        // The frame is heavier and stays lower, so the boards are what you see go up.
        throwPiece(run, p, travel, THROWS.frame);
      }
    }
    // And what is left standing either side of it is pulled over after the car.
    const face = Math.sign(travel.dx * run.tz - travel.dz * run.tx) || 1;
    const ss = struck.map((p) => p.s);
    const lo = Math.min(...ss);
    const hi = Math.max(...ss);
    for (const p of run.pieces) {
      if (p.kind !== 'board' || p.state !== 'up') continue;
      const gap = p.s < lo ? lo - p.s : p.s > hi ? p.s - hi : 0;
      if (gap > WRENCH) continue;
      p.leanTo = face * between(0.2, 0.75) * (1 - (gap / WRENCH) * 0.6);
      run.moving.add(p);
    }
    const first = !run.hit;
    run.hit = true;
    const boards = struck.filter((p) => p.kind === 'board').length;
    for (const fn of listeners) fn({ name: run.name, first, boards, x: taxi.x, z: taxi.z, v, ...travel });
  }

  function step(run, p, dt, groundAt) {
    if (p.state === 'up') {
      // Wrenched: hinged at its foot about the line of the fence.
      p.leanV += ((p.leanTo - p.lean) * LEAN_K - p.leanV * LEAN_C) * dt;
      p.lean += p.leanV * dt;
      qSpin.setFromAxisAngle(axis.set(run.tx, 0, run.tz), p.lean);
      p.q.copy(p.rest).premultiply(qSpin);
      p.pos.set(0, p.h / 2, 0).applyQuaternion(qSpin);
      p.pos.x += p.home.x;
      p.pos.z += p.home.z;
      if (Math.abs(p.leanTo - p.lean) < 0.002 && Math.abs(p.leanV) < 0.02) run.moving.delete(p);
      write(run, p);
      return;
    }
    p.age += dt;
    if (p.age > p.life + FADE) {
      p.state = 'off';
      run.moving.delete(p);
      write(run, p);
      return;
    }
    const surface = groundAt(run.cx + p.pos.x, run.cz + p.pos.z);
    const ground = surface - run.y + p.size.z / 2 + 0.01 + p.i * 0.0008;
    if (p.state === 'air') {
      p.vel.y -= GRAVITY * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.q.premultiply(qSpin.setFromAxisAngle(p.axis, p.spin * dt));
      // Its lowest corner, not its middle: a board coming down on end lands on its end.
      const low = lowest(p);
      if (p.pos.y - low <= ground - p.size.z / 2 && p.vel.y < 0) {
        p.pos.y = ground - p.size.z / 2 + low;
        if (-p.vel.y > REST_VY) {
          p.vel.y *= -BOUNCE;
          p.vel.x *= BOUNCE_KEEP;
          p.vel.z *= BOUNCE_KEEP;
          p.spin *= 0.6;
        } else {
          p.vel.y = 0;
          p.state = 'down';
          flatten(p);
        }
      }
    } else {
      // Down: slide to a stop and lie flat on its face.
      const sp = Math.hypot(p.vel.x, p.vel.z);
      const next = Math.max(0, sp - SLIDE_FRICTION * dt);
      if (sp > 0) { p.vel.x *= next / sp; p.vel.z *= next / sp; }
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      p.q.slerp(p.flat, Math.min(1, 11 * dt));
      p.pos.y += (ground - p.pos.y) * Math.min(1, 14 * dt);
      if (next === 0 && p.life === Infinity) {
        if (surface <= roadY + 0.05) p.life = p.age + ROAD_LIFE;
        else if (p.q.angleTo(p.flat) < 0.01 && Math.abs(p.pos.y - ground) < 0.005) run.moving.delete(p);
      }
    }
    write(run, p, p.age <= p.life ? 1 : 1 - (p.age - p.life) / FADE);
  }

  /** How far the piece's lowest corner is under its middle. */
  function lowest(p) {
    let y = Math.abs(axis.set(1, 0, 0).applyQuaternion(p.q).y) * p.size.x;
    y += Math.abs(axis.set(0, 1, 0).applyQuaternion(p.q).y) * p.size.y;
    y += Math.abs(axis.set(0, 0, 1).applyQuaternion(p.q).y) * p.size.z;
    return y / 2;
  }

  /** The pose it will settle into: whichever broad face is nearer down, its length kept in heading. */
  function flatten(p) {
    axis.set(0, 0, 1).applyQuaternion(p.q);
    const up = axis.y >= 0 ? 1 : -1;
    qFlat.setFromUnitVectors(axis, at.set(0, up, 0));
    p.flat = (p.flat ?? new THREE.Quaternion()).copy(qFlat).multiply(p.q);
  }

  markOccluder(group);

  return {
    group,
    runs,
    entryObjects: runs.map((r) => ({ object: r.holder, x: r.cx, z: r.cz, rand: hash01(r.cx, r.cz) })),
    onSmash(fn) { listeners.push(fn); },
    update(dt, taxi, groundAt) {
      const live = taxi && !taxi.crashed && !taxi.staged && airborne(taxi) < CLEAR_Y;
      for (const run of runs) {
        if (live) check(run, taxi);
        if (!run.moving.size) continue;
        for (const p of [...run.moving]) step(run, p, dt, groundAt);
        run.mesh.instanceMatrix.needsUpdate = true;
      }
    },
    restore() { for (const run of runs) rebuild(run); },
    /** Edit mode's (game/propplace.js): a new run from a plan's entry, and one taken away or put back. */
    add(f) { const run = build(f); markOccluder(run.holder); runs.push(run); return run; },
    take(run) { runs.splice(runs.indexOf(run), 1); unmarkOccluder(run.holder); run.holder.removeFromParent(); },
    put(run) { runs.push(run); group.add(run.holder); markOccluder(run.holder); },
    /** For one that is not coming back: its boards are its own. */
    drop(run) { run.mesh.geometry.dispose(); run.mesh.dispose(); },
  };
}
