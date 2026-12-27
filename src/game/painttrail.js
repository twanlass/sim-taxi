import * as THREE from 'three';
import { TRAIL_UNIFORMS } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { TRACK_EXTENT } from './snow.js';
import { skipWhenEmpty } from '../util/emptypools.js';

/**
 * The paint exhaust (shop part `paint`): the taxi lays a fat wet stripe of paint wherever it drives, so by the
 * end of a shift the city shows where it has been. Every shift is a new color, and the last shift's dries up
 * and breaks apart while the new one goes down.
 *
 * **A map, not marks.** The paint is a `TRAIL_RES`² two-channel map over the ground, painted on the CPU like the
 * snow's tyre tracks (game/snow.js) and read by every surface that faces up at street level (`TRAIL_GLSL` in
 * util/geo.js, util/gputrail.js on WebGPU). So a whole shift of driving costs what one stripe does: no pool to
 * run out, no draw calls, no overdraw, and road, kerb, lawn and bridge deck are all one coat.
 *
 * **What a texel holds is how far inside the paint it is**, not how much paint there is: 0.5 is the edge, and it
 * climbs to 1 over `SOFT` units inside it. The shader cuts it at 0.5, so the outline is a clean curve at any zoom
 * off texels a third of a unit wide, and the slope next to the edge is what it lights as a raised, wet rim.
 * Paint goes down by `max`, so a street driven twice is no thicker than one driven once.
 *
 * Red is this shift's, green the last one's. Pure of the DOM; the dice are handed in.
 */
export const TRAIL_RES = 640;
export const TRAIL_EXTENT = TRACK_EXTENT;
const TEXEL = TRAIL_EXTENT / TRAIL_RES;
export const SOFT = 0.6;          // units from the edge to flat; two texels, the least the filter can draw a curve from
const MELT = 0.22;                // how far two blobs reach for each other before they run together
const UPLOAD = 1 / 15;
/** The stripe: its half width, how far that wanders, and what Loco Mode is worth. */
const WIDE = 0.85;
const WANDER = 0.2;
const LOCO = 1.3;
/** Units between one spit of the pipes and the next, and the most of them one frame can owe. */
const SPIT = [1.6, 3.4];
const JUMP = 4;                   // further than this in a frame was a teleport, not driving
const DRY = 40;                   // seconds the last shift's paint takes to go
/** Paint in the air. */
const DROPS = 96;
const GRAVITY = 20;
const DROP_SIZE = [0.13, 0.27];

/** Car-local, in world units: where the mouths are (geometry/paintpipe.js). */
export const PIPES = Object.freeze({ back: 2.75, height: 0.95, side: 0.62 });

export function createPaintTrail(scene, rng) {
  const data = new Uint8Array(TRAIL_RES * TRAIL_RES * 2);
  const texture = new THREE.DataTexture(data, TRAIL_RES, TRAIL_RES, THREE.RGFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  TRAIL_UNIFORMS.tTrail.value = texture;
  const U = TRAIL_UNIFORMS.uTrail.value;
  U.set(0, 0, TRAIL_EXTENT, 0);

  const inks = PALETTE.trailInks.map((hex) => new THREE.Color(hex));
  const state = { shift: null, ink: 0, painted: false, old: 0, stamps: 0 };
  let dirty = false;
  let sinceUpload = 0;
  let last = null;
  let nextSpit = 0;
  let wander = 0;
  let side = 1;
  let wasUp = 0;
  const ends = [];

  const toTexel = (w) => (w / TRAIL_EXTENT + 0.5) * TRAIL_RES - 0.5;

  /** One body of paint: `parts` are `[ax, az, bx, bz, r]` capsules that run together where they meet. */
  function stamp(parts) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [ax, az, bx, bz, r] of parts) {
      x0 = Math.min(x0, ax - r, bx - r); x1 = Math.max(x1, ax + r, bx + r);
      z0 = Math.min(z0, az - r, bz - r); z1 = Math.max(z1, az + r, bz + r);
    }
    const lo = (w) => Math.max(1, Math.floor(toTexel(w - SOFT)));
    const hi = (w) => Math.min(TRAIL_RES - 2, Math.ceil(toTexel(w + SOFT)));
    const [i0, i1, j0, j1] = [lo(x0), hi(x1), lo(z0), hi(z1)];
    for (let j = j0; j <= j1; j++) {
      const z = ((j + 0.5) / TRAIL_RES - 0.5) * TRAIL_EXTENT;
      for (let i = i0; i <= i1; i++) {
        const x = ((i + 0.5) / TRAIL_RES - 0.5) * TRAIL_EXTENT;
        let d = 1e3;
        for (const [ax, az, bx, bz, r] of parts) {
          const dx = bx - ax, dz = bz - az;
          const len2 = dx * dx + dz * dz;
          const u = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
          const e = Math.hypot(x - ax - u * dx, z - az - u * dz) - r;
          const h = Math.max(0, MELT - Math.abs(d - e)) / MELT;
          d = Math.min(d, e) - h * h * MELT * 0.25;
        }
        const byte = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d / (2 * SOFT))));
        const k = (j * TRAIL_RES + i) * 2;
        if (byte > data[k]) { data[k] = byte; dirty = true; }
      }
    }
    state.stamps++;
    state.painted = true;
  }

  /** A splat: a body, arms thrown out of it, and loose drops past the ends of some of them. */
  function splat(x, z, size) {
    const parts = [[x, z, x, z, size]];
    const arms = 5 + rng.int(0, 3);
    const from = rng.range(0, Math.PI * 2);
    for (let k = 0; k < arms; k++) {
      const a = from + ((k + rng.jitter(0.3)) / arms) * Math.PI * 2;
      const reach = size * rng.range(1.15, 1.75);
      const tip = size * rng.range(0.2, 0.38);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      parts.push([x + c * size * 0.7, z + s * size * 0.7, x + c * reach, z + s * reach, tip]);
      if (rng.chance(0.45)) {
        const out = reach + tip + size * rng.range(0.3, 0.7);
        const r = Math.max(0.17, tip * 0.8);
        parts.push([x + c * out, z + s * out, x + c * out, z + s * out, r]);
      }
    }
    stamp(parts);
  }

  // --- the paint in the air --------------------------------------------------------------------

  const mesh = skipWhenEmpty(new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8),
    new THREE.MeshLambertMaterial({ color: inks[0] }), DROPS));
  mesh.name = 'paint-drops';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const drops = Array.from({ length: DROPS }, () => ({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, floor: 0, lands: 0 }));
  const dummy = new THREE.Object3D();
  const way = new THREE.Vector3();
  const AHEAD = new THREE.Vector3(1, 0, 0);
  let next = 0;
  const hide = () => {
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    for (let i = 0; i < DROPS; i++) { drops[i].live = false; mesh.setMatrixAt(i, dummy.matrix); }
    mesh.instanceMatrix.needsUpdate = true;
  };
  hide();
  function fling(x, y, z, vx, vy, vz, r, floor, lands) {
    Object.assign(drops[next], { live: true, x, y, z, vx, vy, vz, r, floor, lands });
    next = (next + 1) % DROPS;
  }
  function fly(dt) {
    let any = false;
    for (let i = 0; i < DROPS; i++) {
      const d = drops[i];
      if (!d.live) continue;
      any = true;
      d.vy -= GRAVITY * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.y <= d.floor) {
        d.live = false;
        dummy.scale.setScalar(0);
        if (d.lands > 0) splat(d.x, d.z, d.lands);
      } else {
        // Drawn out along the way it is going, and thinner for it.
        const speed = way.set(d.vx, d.vy, d.vz).length();
        const long = 1 + Math.min(0.9, speed * 0.06);
        dummy.position.set(d.x, d.y, d.z);
        dummy.quaternion.setFromUnitVectors(AHEAD, way.divideScalar(speed || 1));
        dummy.scale.set(d.r * long, d.r / Math.sqrt(long), d.r / Math.sqrt(long));
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    if (any) mesh.instanceMatrix.needsUpdate = true;
  }

  // --- the taxi --------------------------------------------------------------------------------

  /** Out of the pipes at (x, z): blobs back and up, a few of them big enough to splat where they come down. */
  function spit(car, fx, fz, floor, hard) {
    const [rx, rz] = [-fz, fx];
    const count = hard > 1 ? 3 : 2;
    for (let k = 0; k < count; k++) {
      side = -side;
      const out = side * rng.range(0.6, 2.6) * hard;
      const back = rng.range(1, 4.5) * hard;
      const keep = car.v * 0.45;
      const r = rng.range(DROP_SIZE[0], DROP_SIZE[1]);
      fling(car.x - fx * PIPES.back + rx * side * PIPES.side, floor + PIPES.height, car.z - fz * PIPES.back + rz * side * PIPES.side,
        fx * (keep - back) + rx * out, rng.range(2.5, 5.5), fz * (keep - back) + rz * out, r, floor, k === 0 ? r * rng.range(2.4, 3.6) : 0);
    }
  }

  /**
   * A frame. `on` is whether the part is fitted and the taxi is out driving; `up` how far it is off the ground,
   * `floor` the height of what is under it, and `shift` which shift this is, or null where there are none.
   */
  function update(dt, car, { on = false, up = 0, floor = 0, shift = 0 } = {}) {
    if (state.shift === null) state.shift = shift;
    else if (shift !== state.shift) { state.shift = shift; recolor(); }
    if (on) {
      const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
      const x = car.x - fx * PIPES.back * 0.85, z = car.z - fz * PIPES.back * 0.85;
      const down = up < 0.1;
      // Off a jump: everything the pipes held on to on the way over, at once.
      if (down && wasUp > 0.9) splat(car.x, car.z, Math.min(2.1, 1.1 + wasUp * 0.3));
      wasUp = down ? 0 : Math.max(wasUp, up);
      if (last && down) {
        const moved = Math.hypot(x - last.x, z - last.z);
        if (moved > 1e-3 && moved < JUMP) {
          wander += moved;
          const hard = car.boost ? LOCO : 1;
          const r = hard * (WIDE + WANDER * Math.sin(wander * 0.83) * Math.sin(wander * 0.37 + 1.1));
          stamp([[last.x, last.z, x, z, r]]);
          nextSpit -= moved;
          if (nextSpit <= 0) {
            nextSpit = rng.range(SPIT[0], SPIT[1]);
            spit(car, fx, fz, floor, hard);
          }
        }
      }
      last = down ? { x, z } : null;
    } else { last = null; wasUp = 0; }
    fly(dt);
    if (state.old > 0) {
      state.old = Math.max(0, state.old - dt / DRY);
      if (state.old === 0) { for (let k = 1; k < data.length; k += 2) data[k] = 0; dirty = true; }
    }
    U.x = state.painted ? 1 : 0;
    U.y = state.old;
    sinceUpload += dt;
    if (dirty && sinceUpload >= UPLOAD) { texture.needsUpdate = true; dirty = false; sinceUpload = 0; }
  }

  function wear() {
    TRAIL_UNIFORMS.uTrailInk.value.copy(inks[state.ink]);
    mesh.material.color.copy(inks[state.ink]);
    for (const cb of ends) cb(inks[state.ink]);
  }
  /** The next color. What is down becomes the last shift's, over anything older. */
  function recolor() {
    TRAIL_UNIFORMS.uTrailOld.value.copy(inks[state.ink]);
    for (let k = 0; k < data.length; k += 2) { data[k + 1] = data[k]; data[k] = 0; }
    state.old = state.painted ? 1 : 0;
    state.ink = (state.ink + 1) % inks.length;
    dirty = true;
    wear();
  }
  /** A new run: a clean city, and a color to start on. */
  function reset() {
    data.fill(0);
    Object.assign(state, { shift: null, ink: rng.int(0, inks.length - 1), painted: false, old: 0 });
    last = null; wasUp = 0; nextSpit = 0; dirty = true; sinceUpload = UPLOAD;
    hide();
    wear();
  }
  state.ink = rng.int(0, inks.length - 1);
  wear();

  return {
    mesh, state, update, reset, recolor, splat, stamp,
    /** The color coming out, and a call whenever it changes (the pipes' own paint). */
    ink: () => inks[state.ink],
    onInk(cb) { ends.push(cb); cb(inks[state.ink]); },
    /** How far inside the paint a point on the ground is, 0..1 with the edge at 0.5. For the tools. */
    paintAt(x, z, channel = 0) {
      const i = Math.round(toTexel(x)), j = Math.round(toTexel(z));
      return i < 0 || j < 0 || i >= TRAIL_RES || j >= TRAIL_RES ? 0 : data[(j * TRAIL_RES + i) * 2 + channel] / 255;
    },
    drops: () => drops.filter((d) => d.live).length,
    data,
  };
}
