import * as THREE from 'three';
import { skipWhenEmpty } from '../util/emptypools.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { markOccluder } from './ssao.js';
import { BIG_HITS } from './bighits.js';

// The rubble off the graveyard wall when the taxi goes through it (city/graveyard.js `WALL_SMASH`;
// Tyler, 2026-12-22: "let the taxi smash through it breaking chunks of it"), and off the headstones
// and the statue it knocks down inside (`shatter`). Each length of wall
// knocked out comes apart into a few blocks of stone and a slab of its coping, thrown on along the
// way the car was going, with a spray of grit. They bounce, slide, lie in the grass for a while and
// shrink away; the hole they came out of stays.
//
// The drawbridge arms' debris (game/armbreak.js) to the letter in how it moves — one world, one
// gravity, one bounce — but in stone and in a pool of its own, since a wall comes down in different
// pieces and more of them. **Scenery, not an obstacle**: nothing here is in the collider, and a
// block costs nobody anything.
//
// Two pools, each one InstancedMesh parked at zero scale, so the frame of the smash links no shader
// (`skipWhenEmpty` draws them for the first two frames to compile them, then hides them while empty).

/** Blocks per length knocked out: two of its wall and one of its coping. */
const BLOCKS_PER_CHUNK = 3;
const GRIT_PER_CHUNK = BIG_HITS ? 10 : 5;
// Enough for two holes at once at five lengths a hole, the most a square hit takes (`HOLE_MAX`).
const MAX_BLOCKS = 36;
const MAX_GRIT = BIG_HITS ? 120 : 60;

const GRAVITY = 26;               // armbreak's, which is the roadworks cones'
// Thrown along the car's travel at this share of its speed — stone is heavy and does not leave at
// the speed of the car that hit it — plus a pop off the bumper and a spread either side.
const BLOCK_CARRY = [0.35, 0.65];
// The big hits (game/bighits.js) lift it: 9 u/s against `GRAVITY` is 1.6 units, over the car's bonnet.
const BLOCK_POP = BIG_HITS ? [4, 9] : [2, 5];
const BLOCK_SPREAD = 2.4;
const BLOCK_SPIN = [4, 10];       // rad/s
const GRIT_CARRY = [0.2, 0.7];
const GRIT_POP = BIG_HITS ? [5, 13] : [3, 7.5];
const GRIT_SPREAD = BIG_HITS ? 7 : 5;
const GRIT_SPIN = [10, 24];
const BOUNCE = 0.28;
const BOUNCE_KEEP = 0.5;
const REST_VY = 2;
const SLIDE_FRICTION = 16;
const SETTLE_RATE = 10;
// Longer on the ground than the arms' pieces (6s): it is the wall, and the hole it came out of is
// still there to read it against.
const BLOCK_LIFE = 12;
const GRIT_LIFE = 3.5;
const FADE = 0.8;

const rand = (r) => r[0] + Math.random() * (r[1] - r[0]);

/**
 * The rubble pools. `stone` and `cap` are the wall's two colours (`graveWall`, `graveWallCap`).
 * Add `group` to the scene.
 */
export function createWallBreak({ stone, cap }) {
  const group = new THREE.Group();
  group.name = 'graveyard-wall-rubble';
  // A unit box, white, coloured per instance and sized per instance.
  const unit = () => bakeColor(new THREE.BoxGeometry(1, 1, 1), new THREE.Color(0xffffff));
  const blockMesh = skipWhenEmpty(new THREE.InstancedMesh(unit(), propMaterial(), MAX_BLOCKS));
  blockMesh.name = 'graveyard-wall-blocks';
  blockMesh.castShadow = true;
  blockMesh.frustumCulled = false;   // see CLAUDE.md on a moving InstancedMesh
  group.add(blockMesh);
  const gritMesh = skipWhenEmpty(new THREE.InstancedMesh(unit(), propMaterial(), MAX_GRIT));
  gritMesh.name = 'graveyard-wall-grit';
  gritMesh.frustumCulled = false;
  group.add(gritMesh);
  markOccluder(group);

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const blocks = [];
  const grit = [];
  for (const [mesh, n, list] of [[blockMesh, MAX_BLOCKS, blocks], [gritMesh, MAX_GRIT, grit]]) {
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, zero);
      mesh.setColorAt(i, stone);
      list.push({
        mesh, i, live: false, age: 0, life: 0,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(), q: new THREE.Quaternion(),
        axis: new THREE.Vector3(), spin: 0, size: new THREE.Vector3(1, 1, 1), half: 0, grounded: false,
      });
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
  // Round-robin, so a third hole takes the oldest rubble rather than finding none.
  let nextBlock = 0;
  let nextGrit = 0;

  const tmp = new THREE.Vector3();
  const qSpin = new THREE.Quaternion();
  const qFlat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const m = new THREE.Matrix4();

  function launch(p, x, y, z, yaw, colour, size, travel, carry, pop, spread, spinR, life) {
    p.live = true;
    p.age = 0;
    p.grounded = false;
    p.pos.set(x, y, z);
    p.q.setFromEuler(euler.set(0, yaw, 0));
    p.size.copy(size);
    p.half = size.y / 2;
    p.life = life + Math.random();
    const { dx, dz, v } = travel;
    const sx = -dz;
    const sz = dx;
    const side = (Math.random() - 0.5) * 2 * spread;
    const ahead = v * rand(carry);
    p.vel.set(dx * ahead + sx * side, rand(pop), dz * ahead + sz * side);
    p.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    p.spin = rand(spinR) * (Math.random() < 0.5 ? -1 : 1);
    p.mesh.setColorAt(p.i, colour);
    p.mesh.instanceColor.needsUpdate = true;
  }

  /**
   * Bring down `pieces` (what `wall.smash` answered: `{ cx, cz, alongX, len }` each) for a car going
   * (dx, dz) at `v`. `foot` is the wall's foot, `wallH` its height and `copeH` its coping's, `thick`
   * how thick it is.
   */
  function smash(pieces, { dx, dz, v, foot, wallH, copeH, thick, copeW }) {
    for (const c of pieces) {
      const yaw = c.alongX ? 0 : Math.PI / 2;
      // Two blocks of the wall, end to end, and the coping slab off the top.
      for (let k = 0; k < BLOCKS_PER_CHUNK; k++) {
        const p = blocks[nextBlock];
        nextBlock = (nextBlock + 1) % MAX_BLOCKS;
        const copeSlab = k === 2;
        const off = copeSlab ? 0 : (k - 0.5) * c.len * 0.5;
        const x = c.cx + (c.alongX ? off : 0);
        const z = c.cz + (c.alongX ? 0 : off);
        // Broken stone is never quite the length it was cut: each block a little short and uneven.
        const size = copeSlab
          ? new THREE.Vector3(c.len * rand([0.7, 1]), copeH, copeW * rand([0.75, 1]))
          : new THREE.Vector3(c.len * 0.5 * rand([0.75, 0.95]), wallH * rand([0.4, 0.6]), thick * rand([0.8, 1]));
        const y = copeSlab ? foot + wallH + copeH / 2 : foot + wallH * (k === 0 ? 0.3 : 0.65);
        launch(p, x, y, z, yaw + rand([-0.2, 0.2]), copeSlab ? cap : stone, size, { dx, dz, v },
          BLOCK_CARRY, BLOCK_POP, BLOCK_SPREAD, BLOCK_SPIN, BLOCK_LIFE);
      }
      for (let k = 0; k < GRIT_PER_CHUNK; k++) {
        const p = grit[nextGrit];
        nextGrit = (nextGrit + 1) % MAX_GRIT;
        const s = rand([0.08, 0.18]);
        const off = (Math.random() - 0.5) * c.len;
        launch(p, c.cx + (c.alongX ? off : 0), foot + Math.random() * wallH, c.cz + (c.alongX ? 0 : off),
          Math.random() * Math.PI, Math.random() < 0.3 ? cap : stone, new THREE.Vector3(s, s, s), { dx, dz, v },
          GRIT_CARRY, GRIT_POP, GRIT_SPREAD, GRIT_SPIN, GRIT_LIFE);
      }
    }
  }

  /**
   * Break one standing thing — a headstone, the statue — that was `h` tall and `w` across, its foot
   * at `foot`, into `count` blocks of `colour` and a spray of grit, thrown on along (dx, dz) at `v`.
   */
  function shatter(x, z, { dx, dz, v, foot, h, w, colour, count = 3 }) {
    for (let k = 0; k < count; k++) {
      const p = blocks[nextBlock];
      nextBlock = (nextBlock + 1) % MAX_BLOCKS;
      const size = new THREE.Vector3(w * rand([0.35, 0.6]), (h / count) * rand([0.8, 1.2]), w * rand([0.25, 0.45]));
      launch(p, x, foot + (h * (k + 0.5)) / count, z, Math.random() * Math.PI, colour, size, { dx, dz, v },
        BLOCK_CARRY, BLOCK_POP, BLOCK_SPREAD, BLOCK_SPIN, BLOCK_LIFE);
    }
    for (let k = 0; k < count * (BIG_HITS ? 5 : 2); k++) {
      const p = grit[nextGrit];
      nextGrit = (nextGrit + 1) % MAX_GRIT;
      const g = rand([0.08, 0.16]);
      launch(p, x + (Math.random() - 0.5) * w, foot + Math.random() * h, z + (Math.random() - 0.5) * w,
        Math.random() * Math.PI, colour, new THREE.Vector3(g, g, g), { dx, dz, v },
        GRIT_CARRY, GRIT_POP, GRIT_SPREAD, GRIT_SPIN, GRIT_LIFE);
    }
  }

  /** Lies `p` flat on whichever face is nearest down: the yaw of its long axis, nothing else. */
  function flatOf(p) {
    tmp.set(1, 0, 0).applyQuaternion(p.q);
    euler.set(0, Math.atan2(-tmp.z, tmp.x), 0);
    return qFlat.setFromEuler(euler);
  }

  function update(dt, groundAt = () => 0) {
    const dirty = new Set();
    for (const p of [...blocks, ...grit]) {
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
        const sp = Math.hypot(p.vel.x, p.vel.z);
        const next = Math.max(0, sp - SLIDE_FRICTION * dt);
        if (sp > 0) { p.vel.x *= next / sp; p.vel.z *= next / sp; }
        p.pos.x += p.vel.x * dt;
        p.pos.z += p.vel.z * dt;
        // Off a kerb: down onto the road below it.
        if (ground < p.pos.y - 0.05) p.grounded = false;
        else p.pos.y = ground;
        p.q.slerp(flatOf(p), Math.min(1, SETTLE_RATE * dt));
      }
      const shrink = p.age <= p.life ? 1 : 1 - (p.age - p.life) / FADE;
      scale.copy(p.size).multiplyScalar(shrink);
      m.compose(p.pos, p.q, scale);
      p.mesh.setMatrixAt(p.i, m);
    }
    for (const mesh of dirty) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    smash,
    shatter,
    update,
    /** Pieces in the air or on the ground, for the tools. */
    live: () => [...blocks, ...grit].filter((p) => p.live),
    /** All of it gone at once. */
    clear() {
      for (const p of [...blocks, ...grit]) { p.live = false; p.mesh.setMatrixAt(p.i, zero); }
      blockMesh.instanceMatrix.needsUpdate = true;
      gritMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
