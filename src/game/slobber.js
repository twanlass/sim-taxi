import * as THREE from 'three';
import { color } from '../palette.js';
import { deckHeightAt } from '../city/river.js';
import { ROAD_Y } from '../sim/traffic.js';
import { skipWhenEmpty } from '../util/emptypools.js';

/**
 * The dog's slobber (shop part `dog`; Tyler, 2026-12-27: "Slobber vfx from the tongue?"). Off the end of the tongue:
 * stopped, two strings of it stretch, let go and splat on the road; moving, drops are flung off it, a few at speed, a
 * lot of them each time it cracks across in a drift, and a mouthful forward on the brakes.
 *
 * One instanced bead in every size and stretch: a drop, a string and a splat are the same round thing. Render
 * only, and it lands on nothing but the road.
 */
export const SLOBBER_POOL = 40;
const STRINGS = 2;
const GRAVITY = 24;
const DRAG = 1.1;                 // 1/s
const SPLAT = 0.9;                // s a splat takes to dry up
const STRING_EVERY = 1.1;         // s a string takes to grow, its longest
const STRING_LEN = 0.75;
const BEAD = 0.13;                // world units: ~2 px across at play zoom, three times that on a phone
const Y = new THREE.Vector3(0, 1, 0);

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
  // Clear, and lifted off its light as the tyres' spray is: opaque in a low sun it was popcorn.
  const material = new THREE.MeshLambertMaterial({
    color: color('slobber'), emissive: color('slobberGlow'), transparent: true, opacity: 0.8, depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, SLOBBER_POOL + STRINGS * 2);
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
  const drops = Array.from({ length: SLOBBER_POOL }, () => ({ t: Infinity, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, floor: 0, down: false }));
  const strings = Array.from({ length: STRINGS }, (_, n) => ({ t: -0.5 * n, side: n ? 1 : -1 }));
  /** What is drawn this frame: place, turn, stretch. */
  const shown = Array.from({ length: mesh.instanceMatrix.count }, () => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() }));
  const m = new THREE.Matrix4();
  const way = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  let next = 0;
  let owed = 0;
  let seed = 7;
  // Its own stream, as the sparkles': drool is not a reason to reshuffle a run.
  const roll = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  /** Let one go from `p` at (`x`, `y`, `z`) u/s. The oldest gives way. */
  const spit = (p, x, y, z, size, floor) => {
    const d = drops[next];
    next = (next + 1) % SLOBBER_POOL;
    d.t = 0; d.p.copy(p); d.v.set(x, y, z); d.size = size; d.floor = floor; d.down = false;
  };

  /**
   * @param from null with no tongue out, or `{ at, right, carry, calm, back, whip, brake, floor }`: the end of the tongue,
   *   the car's right and its velocity in the world; 0..1 stopped; 0..1 blown back; how fast the tongue is swinging
   *   (its `side` a second); u/s² of braking; and the road's height under it.
   */
  function update(dt, from = null) {
    let count = 0;
    const draw = (p, q, x, y, z) => { const s = shown[count++]; s.p.copy(p); if (q) s.q.copy(q); else s.q.identity(); s.s.set(x, y, z); };
    if (from) {
      const { right, carry, calm, back, whip, brake, floor } = from;
      for (const s of strings) {
        if (calm < 0.5) { s.t = s.side > 0 ? -0.5 : 0; continue; }
        s.t += dt;
        if (s.t <= 0) continue;
        const u = Math.min(1, s.t / STRING_EVERY);
        const len = STRING_LEN * u * u;
        const bead = BEAD * (0.6 + 0.7 * u);
        // Off the sides of the end of it, where a tongue drips.
        at.copy(from.at).addScaledVector(right, s.side * 0.17);
        const top = at.y;
        at.y = Math.max(floor + bead, top - len);
        if (u >= 1) {
          spit(at, 0, -1, 0, bead, floor);
          s.t = -0.25 - 0.9 * roll();
          continue;
        }
        draw(at, null, bead * (1 - 0.25 * u), bead * (1 + 0.5 * u), bead * (1 - 0.25 * u));
        at.y = (top + at.y) / 2;
        draw(at, null, 0.055 - 0.025 * u, len / 2 + 0.04, 0.055 - 0.025 * u);
      }
      const crack = Math.min(1, Math.max(0, Math.abs(whip) - 2.5) / 7);
      const spill = calm < 0.5 ? Math.min(1, Math.max(0, brake - 12) / 16) : 0;
      owed = Math.min(3, owed + dt * (3 * back + 60 * crack * back + 34 * spill));
      while (owed >= 1) {
        owed -= 1;
        const out = Math.sign(whip || 1) * (0.6 + 0.8 * roll()) * (2 + 8.5 * crack) + (roll() - 0.5) * 2;
        const keep = 0.5 + 0.2 * roll() + 0.5 * spill;
        const up = 2.2 + 3 * roll() + 2 * crack;
        spit(from.at, carry.x * keep + right.x * out, up, carry.z * keep + right.z * out, BEAD * (0.7 + 0.9 * roll() * roll() + 0.3 * crack), floor);
      }
    } else {
      owed = 0;
      strings.forEach((s) => { s.t = s.side > 0 ? -0.5 : 0; });
    }

    for (const d of drops) {
      if (d.t === Infinity) continue;
      d.t += dt;
      if (d.down) {
        if (d.t >= SPLAT) { d.t = Infinity; continue; }
        // Out flat at once, and dried up from there.
        const wide = d.size * (1.2 + 1.3 * Math.min(1, d.t / 0.08)) * Math.min(1, (SPLAT - d.t) / (SPLAT * 0.6));
        draw(d.p, null, wide, 0.03, wide);
        continue;
      }
      d.v.x *= Math.exp(-dt * DRAG);
      d.v.z *= Math.exp(-dt * DRAG);
      d.v.y -= GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      if (d.p.y <= d.floor + 0.03) { d.p.y = d.floor + 0.03; d.t = 0; d.down = true; draw(d.p, null, d.size * 1.2, 0.03, d.size * 1.2); continue; }
      const speed = d.v.length();
      const pull = Math.min(2.6, speed * 0.2);
      const thin = 1 / Math.sqrt(1 + pull);
      way.copy(d.v).divideScalar(Math.max(1e-6, speed));
      draw(d.p, turn.setFromUnitVectors(Y, way), d.size * thin, d.size * (1 + pull), d.size * thin);
    }
    for (let k = 0; k < count; k++) mesh.setMatrixAt(k, m.compose(shown[k].p, shown[k].q, shown[k].s));
    for (let k = count; k < drawn; k++) mesh.setMatrixAt(k, NONE);
    if (count || drawn) mesh.instanceMatrix.needsUpdate = true;
    drawn = count;
  }

  return {
    mesh,
    update,
    shown: () => shown.slice(0, drawn),
    /** How many are in the air, and how many lie on the road. */
    state: () => ({ flying: drops.filter((d) => d.t < Infinity && !d.down).length, down: drops.filter((d) => d.t < Infinity && d.down).length }),
    reset() {
      for (const d of drops) d.t = Infinity;
      strings.forEach((s) => { s.t = s.side > 0 ? -0.5 : 0; });
      owed = 0;
      update(0);
    },
  };
}
