import * as THREE from 'three';
import { skipWhenEmpty } from '../util/emptypools.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { markOccluder } from './ssao.js';

// The drawbridge's gate arms snap when the taxi goes through them (Tyler, 2026-12-21: "the arms
// sort of like spin like they're physics-based. It would be nice if they just like snapped off and
// broke into pieces and there's a little bit of debris"). They used to be flung up to vertical and
// dropped back 1.6s later, which read as a hinge on a spring rather than as a car going through a
// pole. Now the arm breaks off a short stub at the post, the rest of it comes apart in a few striped
// lengths that tumble down the road the way the taxi was going, with a spray of splinters, and the
// stub stays on the post until the next cycle brings a new arm. `?armbreak=classic` is the fling.
//
// **Scenery, not an obstacle**, like the box truck's load (game/boxspill.js): nothing here is in
// sim/collisions.js and a piece costs no one anything.
//
// Two pools, each one InstancedMesh parked at zero scale, so the frame of the smash links no shader
// (`skipWhenEmpty` draws them for the first two frames to compile them, then hides them while empty).
// Integrated per frame rather than closed form: a length comes off the deck, bounces once or twice
// and slides to a stop, and that is easier to say as a velocity than as a curve.

// The stub left standing on the post, units of arm.
export const STUB_LEN = 0.55;
// One length of broken arm: three stripes of `stripedBar`, stretched per instance to share out
// whatever the arm's length is.
export const CHUNK_LEN = 2.1;
const CHUNKS_PER_ARM = 6;
const SPLINTERS_PER_ARM = 14;

const GRAVITY = 26;               // the roadworks cones' (CONE_GRAVITY): one world, one gravity
// Thrown along the taxi's travel at this fraction of its speed — a pole does not leave at the speed
// of the car that hit it — plus a pop off the bumper and a spread across the road.
const CHUNK_CARRY = [0.3, 0.55];
const CHUNK_POP = [2.5, 5.5];
const CHUNK_SPREAD = 2.2;
const CHUNK_SPIN = [5, 12];       // rad/s
const SPLINTER_CARRY = [0.15, 0.5];
const SPLINTER_POP = [3, 8];
const SPLINTER_SPREAD = 5;
const SPLINTER_SPIN = [14, 30];
// What the ground gives back: a hard landing bounces, a soft one stays down and slides.
const BOUNCE = 0.32;
const BOUNCE_KEEP = 0.55;         // horizontal speed kept through a bounce
const REST_VY = 2;                // u/s down, below which it stops bouncing
const SLIDE_FRICTION = 14;        // u/s^2 while sliding
const SETTLE_RATE = 10;           // how fast a grounded piece lies flat, 1/s
// How long a piece lies in the road, and how long it takes to shrink out of it. Long enough to be
// what the player sees in the mirror; short enough that the bridge is clean the next time round.
const CHUNK_LIFE = 6;
const SPLINTER_LIFE = 3.5;
const FADE = 0.6;

const rand = (r) => r[0] + Math.random() * (r[1] - r[0]);

/**
 * The debris for both gate arms. `chunkGeo` is a striped length `CHUNK_LEN` long built by the
 * caller (drawbridge.js owns the stripes), centred on its own origin; `colors` are the arm's two
 * stripe colours, for the splinters. Add `group` to the scene.
 */
export function createArmBreak({ chunkGeo, colors }) {
  const group = new THREE.Group();
  group.name = 'drawbridge-arm-debris';

  const chunkMesh = skipWhenEmpty(new THREE.InstancedMesh(chunkGeo, propMaterial(), CHUNKS_PER_ARM * 2));
  chunkMesh.name = 'drawbridge-arm-chunks';
  chunkMesh.castShadow = true;
  chunkMesh.frustumCulled = false;   // see CLAUDE.md on a moving InstancedMesh
  group.add(chunkMesh);

  const splinterGeo = bakeColor(new THREE.BoxGeometry(0.34, 0.09, 0.09), new THREE.Color(0xffffff));
  const splinterMesh = skipWhenEmpty(new THREE.InstancedMesh(splinterGeo, propMaterial(), SPLINTERS_PER_ARM * 2));
  splinterMesh.name = 'drawbridge-arm-splinters';
  splinterMesh.frustumCulled = false;
  group.add(splinterMesh);
  markOccluder(group);

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const pieces = [];
  for (const [mesh, n, splinter] of [[chunkMesh, CHUNKS_PER_ARM * 2, false], [splinterMesh, SPLINTERS_PER_ARM * 2, true]]) {
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, zero);
      if (splinter) mesh.setColorAt(i, colors[i % 2]);
      pieces.push({
        mesh, i, splinter, live: false, age: 0, life: 0,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(), q: new THREE.Quaternion(),
        axis: new THREE.Vector3(), spin: 0, sx: 1, half: 0, grounded: false,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const tmp = new THREE.Vector3();
  const qSpin = new THREE.Quaternion();
  const qFlat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const m = new THREE.Matrix4();

  function slot(arm, splinter, k) {
    const base = splinter ? CHUNKS_PER_ARM * 2 + arm * SPLINTERS_PER_ARM : arm * CHUNKS_PER_ARM;
    return pieces[base + k];
  }

  function launch(p, at, quat, dir, v, carry, pop, spread, spinR, from) {
    p.live = true;
    p.age = 0;
    p.grounded = false;
    p.pos.copy(at);
    p.q.copy(quat);
    // Across the road, away from where the taxi hit it: the far end of a long arm swings wide.
    const side = Math.sign(at.x - from) || (Math.random() < 0.5 ? -1 : 1);
    p.vel.set(
      side * Math.random() * spread + (Math.random() - 0.5) * spread * 0.5,
      rand(pop),
      dir * v * rand(carry),
    );
    p.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    p.spin = rand(spinR) * (Math.random() < 0.5 ? -1 : 1);
  }

  /**
   * Snap arm `k` (0 or 1). `armObj` is its group, `len` its length along local +x, `dir` the way
   * the taxi was going along z (+1 or -1), `v` its speed, `x` where across the road it hit.
   */
  function snap(k, armObj, len, { dir = 1, v = 20, x = null } = {}) {
    armObj.updateWorldMatrix(true, false);
    const quat = armObj.getWorldQuaternion(new THREE.Quaternion());
    const from = x ?? armObj.getWorldPosition(tmp).x + len / 2;
    const rest = len - STUB_LEN;
    const n = Math.max(2, Math.min(CHUNKS_PER_ARM, Math.round(rest / CHUNK_LEN)));
    const each = rest / n;
    for (let c = 0; c < CHUNKS_PER_ARM; c++) {
      const p = slot(k, false, c);
      if (c >= n) { p.live = false; continue; }
      const at = armObj.localToWorld(new THREE.Vector3(STUB_LEN + each * (c + 0.5), 0, 0));
      launch(p, at, quat, dir, v, CHUNK_CARRY, CHUNK_POP, CHUNK_SPREAD, CHUNK_SPIN, from);
      p.sx = each / CHUNK_LEN;
      p.half = 0.16;
      p.life = CHUNK_LIFE + Math.random();
    }
    // The splinters come off the break, which is wherever the bumper was.
    for (let c = 0; c < SPLINTERS_PER_ARM; c++) {
      const p = slot(k, true, c);
      const along = Math.min(len, Math.max(STUB_LEN, (from - armObj.getWorldPosition(tmp).x) + (Math.random() - 0.5) * 3));
      const at = armObj.localToWorld(new THREE.Vector3(along, 0, 0));
      launch(p, at, quat, dir, v, SPLINTER_CARRY, SPLINTER_POP, SPLINTER_SPREAD, SPLINTER_SPIN, from);
      p.sx = 0.6 + Math.random() * 0.9;
      p.half = 0.045;
      p.life = SPLINTER_LIFE + Math.random();
    }
  }

  /** Lies `p` flat: the yaw of its long axis, nothing else. */
  function flatOf(p) {
    tmp.set(1, 0, 0).applyQuaternion(p.q);
    euler.set(0, Math.atan2(-tmp.z, tmp.x), 0);
    return qFlat.setFromEuler(euler);
  }

  function update(dt, groundAt = () => 0) {
    const dirty = new Set();
    for (const p of pieces) {
      if (!p.live) continue;
      dirty.add(p.mesh);
      p.age += dt;
      if (p.age >= p.life + FADE) {
        p.live = false;
        p.mesh.setMatrixAt(p.i, zero);
        continue;
      }
      const ground = groundAt(p.pos.x, p.pos.z) + p.half;
      if (!p.grounded) {
        p.vel.y -= GRAVITY * dt;
        p.pos.addScaledVector(p.vel, dt);
        qSpin.setFromAxisAngle(p.axis, p.spin * dt);
        p.q.premultiply(qSpin);
        if (p.pos.y <= ground) {
          p.pos.y = ground;
          if (-p.vel.y > REST_VY) {
            p.vel.y = -p.vel.y * BOUNCE;
            p.vel.x *= BOUNCE_KEEP;
            p.vel.z *= BOUNCE_KEEP;
            p.spin *= 0.5;
          } else {
            p.vel.y = 0;
            p.grounded = true;
          }
        }
      } else {
        // Sliding to a stop, and turning over onto a face as it goes.
        const sp = Math.hypot(p.vel.x, p.vel.z);
        const next = Math.max(0, sp - SLIDE_FRICTION * dt);
        if (sp > 0) { p.vel.x *= next / sp; p.vel.z *= next / sp; }
        p.pos.x += p.vel.x * dt;
        p.pos.z += p.vel.z * dt;
        // The ground went out from under it — a leaf tipped past what anything lies on.
        if (ground < p.pos.y - 0.05) p.grounded = false;
        else p.pos.y = ground;
        p.q.slerp(flatOf(p), Math.min(1, SETTLE_RATE * dt));
      }
      const shrink = p.age <= p.life ? 1 : 1 - (p.age - p.life) / FADE;
      scale.set(p.sx * shrink, shrink, shrink);
      m.compose(p.pos, p.q, scale);
      p.mesh.setMatrixAt(p.i, m);
    }
    for (const mesh of dirty) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    snap,
    update,
    /** Pieces in the air or on the road, for tools/probe.mjs. */
    live: () => pieces.filter((p) => p.live),
    /** Every piece off the road at once. */
    clear() {
      for (const p of pieces) { p.live = false; p.mesh.setMatrixAt(p.i, zero); }
      chunkMesh.instanceMatrix.needsUpdate = true;
      splinterMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
