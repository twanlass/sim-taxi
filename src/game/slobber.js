import * as THREE from 'three';
import { color } from '../palette.js';
import { deckHeightAt } from '../city/river.js';
import { ROAD_Y } from '../sim/traffic.js';
import { skipWhenEmpty } from '../util/emptypools.js';
import { GPU } from '../util/gpu.js';
import { instanceAlpha } from '../util/gpunodes.js';

/**
 * The dog's slobber (shop part `dog`; Tyler, 2026-12-27: "Slobber vfx from the tongue?"). Off the end of the tongue:
 * stopped, three strings of it stretch, let go and splat on the road; moving, drops are flung off it, a few at speed, a
 * lot of them each time it cracks across in a drift, and a mouthful forward on the brakes.
 *
 * One instanced bead in every size and stretch: a drop, a string and a splat are the same round thing. Render
 * only, and it lands on nothing but the road.
 *
 * No two alike (Tyler, the same evening: "a little too opaque and a little too uniform"): it leaves in gobs of one to five,
 * most of a gob is mist and one in seven is a glob, and each has its own clearness, wobble and shape of splat. A
 * clear thing is seen by its shine, so all but the mist carry a small bright glint and the body can be faint.
 */
export const SLOBBER_POOL = 64;
const STRINGS = 3;
/** Every drop and both halves of every string, and a glint for each. */
export const SLOBBER_DRAWN = (SLOBBER_POOL + STRINGS * 2) * 2;
const GRAVITY = 24;
const DRAG = 1.1;                 // 1/s
const SPLAT = 0.8;                // s the quickest splat takes to dry up, the slowest twice that
const BEAD = 0.13;                // world units: ~2 px across at play zoom, three times that on a phone
const GLINT_FROM = 0.075;         // the smallest bead that carries one
const Y = new THREE.Vector3(0, 1, 0);
/** Where a bead's glint sits, in its own radii: toward the camera and the sky, which the fixed view never changes. */
const GLINT = new THREE.Vector3(0.2, 0.62, 0.5);

const from = { at: new THREE.Vector3(), right: new THREE.Vector3(), carry: new THREE.Vector3(), floor: 0 };
/** What `update` is fed, or null with no tongue out: `tip(at)` finds the end of it, `push` is game/dog.js's `slobber`. */
export function drool(taxi, tip, push) {
  if (taxi.staged || taxi.crashed || !tip(from.at)) return null;
  from.right.set(Math.sin(taxi.yaw), 0, Math.cos(taxi.yaw));
  from.carry.set(Math.cos(taxi.yaw) * taxi.v, 0, -Math.sin(taxi.yaw) * taxi.v);
  from.floor = ROAD_Y + deckHeightAt(from.at.x, from.at.z).y;
  return Object.assign(from, push);
}

export function createSlobber({ scene = null } = {}) {
  const geometry = new THREE.IcosahedronGeometry(1, 2);
  // A ball's own normals: the icosahedron's faces would sparkle at this size.
  geometry.attributes.normal.copyArray(geometry.attributes.position.array);
  const alphas = new Float32Array(SLOBBER_DRAWN);
  geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));
  // Lifted off its light as the tyres' spray is: opaque in a low sun it was popcorn.
  const material = new THREE.MeshLambertMaterial({
    color: color('slobber'), emissive: color('slobberGlow'), transparent: true, depthWrite: false,
  });
  // The dust's alpha patch, verbatim, so the cache key can be the dust's own.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= vAlpha;');
  };
  if (GPU) instanceAlpha(material);
  const mesh = new THREE.InstancedMesh(geometry, material, SLOBBER_DRAWN);
  mesh.name = 'slobber';
  mesh.frustumCulled = false;     // it moves (CLAUDE.md)
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const NONE = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let k = 0; k < mesh.count; k++) mesh.setMatrixAt(k, NONE);
  skipWhenEmpty(mesh);
  mesh.renderOrder = 2;          // over the wet road and its marks
  scene?.add(mesh);
  let drawn = 0;
  const drops = Array.from({ length: SLOBBER_POOL }, () => ({ t: Infinity, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, floor: 0, down: false, clear: 0, oval: 0, spin: 0 }));
  const strings = Array.from({ length: STRINGS }, () => ({ t: 0, side: 0, every: 1, len: 0, fat: 1 }));
  /** What is drawn this frame: place, turn, stretch. */
  const shown = Array.from({ length: mesh.instanceMatrix.count }, () => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(), a: 0 }));
  const m = new THREE.Matrix4();
  const way = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  let next = 0;
  let owed = 0;
  let gob = 1;
  let seed = 7;
  // Its own stream, as the sparkles': drool is not a reason to reshuffle a run.
  const roll = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  /** String `n` starts over after `wait` s, somewhere else along the end of the tongue, as long and as thick as it comes. */
  const hang = (n, wait) => {
    const s = strings[n];
    s.t = -wait;
    s.side = -0.24 + 0.24 * n + 0.14 * (roll() - 0.5);
    s.every = 0.6 + 1.3 * roll();
    s.len = 0.25 + 0.85 * roll();
    s.fat = 0.5 + 0.9 * roll();
  };
  const dry = () => { for (let n = 0; n < STRINGS; n++) hang(n, 0.45 * n); };
  dry();

  /** Let one go from `p` at (`x`, `y`, `z`) u/s. The oldest gives way. */
  const spit = (p, x, y, z, size, floor) => {
    const d = drops[next];
    next = (next + 1) % SLOBBER_POOL;
    d.t = 0; d.p.copy(p); d.v.set(x, y, z); d.size = size; d.floor = floor; d.down = false;
    d.clear = 0.2 + 0.32 * roll(); d.oval = roll(); d.spin = Math.PI * 2 * roll();
  };

  /**
   * @param from null with no tongue out, or `{ at, right, carry, calm, back, whip, brake, floor }`: the end of the tongue,
   *   the car's right and its velocity in the world; 0..1 stopped; 0..1 blown back; how fast the tongue is swinging
   *   (its `side` a second); u/s² of braking; and the road's height under it.
   */
  function update(dt, from = null) {
    let count = 0;
    const draw = (p, q, x, y, z, a) => { const s = shown[count++]; s.p.copy(p); if (q) s.q.copy(q); else s.q.identity(); s.s.set(x, y, z); s.a = a; };
    if (from) {
      const { right, carry, calm, back, whip, brake, floor } = from;
      if (calm < 0.5) {
        // Pulled off with a string hanging: it is left behind rather than gone.
        for (const s of strings) if (s.t > 0) spit(at.copy(from.at).addScaledVector(right, s.side), carry.x * 0.6, 0, carry.z * 0.6, BEAD * s.fat, floor);
        dry();
      } else for (let n = 0; n < STRINGS; n++) {
        const s = strings[n];
        s.t += dt;
        if (s.t <= 0) continue;
        const u = Math.min(1, s.t / s.every);
        const len = s.len * u * u;
        const bead = BEAD * s.fat * (0.5 + 0.6 * u);
        at.copy(from.at).addScaledVector(right, s.side);
        const top = at.y;
        at.y = Math.max(floor + bead, top - len);
        if (u >= 1) {
          spit(at, 0, -1, 0, bead, floor);
          hang(n, 0.1 + 1.3 * roll());
          continue;
        }
        draw(at, null, bead * (1 - 0.25 * u), bead * (1 + 0.5 * u), bead * (1 - 0.25 * u), 0.42);
        // The thread stops at the bead: through it, it showed.
        const low = Math.min(top, at.y + bead * 0.8);
        at.y = (top + low) / 2;
        const thread = (0.05 - 0.028 * u) * (0.6 + 0.4 * s.fat);
        draw(at, null, thread, (top - low) / 2 + 0.03, thread, 0.5);
      }
      const crack = Math.min(1, Math.max(0, Math.abs(whip) - 2.5) / 7);
      const spill = calm < 0.5 ? Math.min(1, Math.max(0, brake - 12) / 16) : 0;
      owed = Math.min(5, owed + dt * (4 * back + 75 * crack * back + 42 * spill));
      while (owed >= gob) {
        owed -= gob;
        // A gob goes one way and comes apart on it: what is flung hardest is the smallest.
        const far = 0.4 + 1.1 * roll();
        const keep = 0.45 + 0.25 * roll() + 0.5 * spill;
        const lift = 1.4 + 4 * roll() + 2 * crack;
        for (let k = 0; k < gob; k++) {
          const kind = roll();
          const size = BEAD * (kind < 0.6 ? 0.32 + 0.35 * roll() : kind < 0.85 ? 0.75 + 0.5 * roll() : 1.4 + 0.7 * roll());
          const fling = kind < 0.6 ? 0.75 + 0.6 * roll() : 0.6 + 0.3 * roll();
          const out = Math.sign(whip || 1) * far * fling * (2 + 8.5 * crack) + (roll() - 0.5) * 1.6;
          const on = keep + 0.12 * (roll() - 0.5);
          spit(from.at, carry.x * on + right.x * out, lift * fling + roll(), carry.z * on + right.z * out, size, floor);
        }
        gob = 1 + Math.floor(5 * roll() * roll());
      }
    } else {
      owed = 0;
      dry();
    }

    for (const d of drops) {
      if (d.t === Infinity) continue;
      d.t += dt;
      if (d.down) {
        const life = SPLAT * (1 + d.oval);
        if (d.t >= life) { d.t = Infinity; continue; }
        // Out flat at once, longer than it is wide, and it goes clear as it dries.
        const wide = d.size * (1.1 + (0.4 + 0.8 * d.oval) * Math.min(1, d.t / 0.08));
        const left = Math.min(1, (life - d.t) / (life * 0.7));
        draw(d.p, turn.setFromAxisAngle(Y, d.spin), wide * (1 + 0.6 * d.oval), 0.03, wide * (1 - 0.35 * d.oval), d.clear * 0.7 * left);
        continue;
      }
      d.v.x *= Math.exp(-dt * DRAG);
      d.v.z *= Math.exp(-dt * DRAG);
      d.v.y -= GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y <= d.floor + 0.03) { d.p.y = d.floor + 0.03; d.t = 0; d.down = true; draw(d.p, null, d.size * 1.2, 0.03, d.size * 1.2, d.clear); continue; }
      const speed = d.v.length();
      const pull = Math.min(2.6, speed * 0.2);
      const thin = 1 / Math.sqrt(1 + pull);
      way.copy(d.v).divideScalar(Math.max(1e-6, speed));
      // Loose water: it wobbles across the way it flies, each to its own beat.
      const wob = 0.28 * Math.sin(d.spin + d.t * (17 + 14 * d.oval));
      draw(d.p, turn.setFromUnitVectors(Y, way), d.size * thin * (1 + wob), d.size * (1 + pull * (0.5 + 0.7 * d.oval)), d.size * thin * (1 - wob), d.clear);
    }
    // The glints, over the bodies. A splat has none, which read as an eye: it has a bead that broke off it instead.
    for (let k = 0, bodies = count; k < bodies; k++) {
      const { p, q, s, a } = shown[k];
      const across = Math.min(s.x, s.z);
      if (Math.max(s.x, s.y, s.z) < GLINT_FROM || across < 0.04) continue;
      if (s.y < across * 0.45) {
        at.set(s.x * 1.5, 0, s.z * 0.5).applyQuaternion(q).add(p);
        draw(at, q, across * 0.3, 0.03, across * 0.24, a);
        continue;
      }
      draw(at.copy(p).addScaledVector(GLINT, across), q, across * 0.22, Math.max(across * 0.22, s.y * 0.28), across * 0.22, Math.min(0.9, a * 2.2));
    }
    for (let k = 0; k < count; k++) { mesh.setMatrixAt(k, m.compose(shown[k].p, shown[k].q, shown[k].s)); alphas[k] = shown[k].a; }
    for (let k = count; k < drawn; k++) mesh.setMatrixAt(k, NONE);
    if (count || drawn) { mesh.instanceMatrix.needsUpdate = true; geometry.attributes.aAlpha.needsUpdate = true; }
    drawn = count;
  }

  return {
    mesh,
    update,
    shown: () => shown.slice(0, drawn),
    /** How many are in the air, how many lie on the road, and how many strings hang. */
    state: () => ({ strings: strings.filter((s) => s.t > 0).length, flying: drops.filter((d) => d.t < Infinity && !d.down).length, down: drops.filter((d) => d.t < Infinity && d.down).length }),
    reset() {
      for (const d of drops) d.t = Infinity;
      dry();
      owed = 0;
      update(0);
    },
  };
}
