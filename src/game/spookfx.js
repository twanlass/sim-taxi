import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { unlitMaterial } from '../util/geo.js';
import { skipWhenEmpty } from '../util/emptypools.js';
import { ROAD_Y } from '../sim/traffic.js';
import { BILLBOARD } from './camera.js';
import { inkAs } from './inkclass.js';

/**
 * The light and smoke of the getaway's easter egg (game/spook.js; Tyler, 2026-12-27: "Needs vfx. The pill
 * and the cop car on chomp"). Three pools, one draw call each:
 *
 *  - **waves**, flat rings on the road: the pill's slow ripple, the wave that goes out over the city when it
 *    is taken, the one that closes on the taxi as it bites and the one that leaves it as the nose slams;
 *  - **motes**, soft dots of light: the pill's halo and its three comets, the burst when it is taken, the
 *    ones a biting taxi breathes in and spits out, and the few that come off it for as long as it lasts;
 *  - **souls**, a little ghost in a police cap that floats off the taxi for each cop swallowed.
 *
 * Waves and motes are added on, so they fade by going dark: no per-instance alpha, and no shader patch.
 */
const WAVES = 14;
const COMETS = 3;
const TAIL = 9;
const LOOSE = 170;
const MOTES = 2 + COMETS * TAIL + LOOSE;
const SOULS = 6;
/** World units the taken pill's wave reaches: past the edge of the frame at play zoom. */
const WAVE_FAR = 46;
const SOUL_LIFE = 1.5;

const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);
/**
 * Draw `n` of a pool. None is one of no size, which `skipWhenEmpty` hides: a pool with a count of 0 from
 * the start is never handed to the renderer, and its shader would link on the frame the pill is taken.
 */
export function fill(mesh, n) {
  if (!n) mesh.setMatrixAt(0, NOTHING);
  mesh.count = Math.max(1, n);
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

const smooth = (t) => t * t * (3 - 2 * t);

function vertexLevels(geometry, level) {
  const { position } = geometry.attributes;
  const rgb = new Float32Array(position.count * 3);
  for (let k = 0; k < position.count; k++) rgb.fill(level(Math.hypot(position.getX(k), position.getY(k), position.getZ(k))), k * 3, k * 3 + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return geometry;
}

function pool(name, geometry, count, extra = {}) {
  const mesh = new THREE.InstancedMesh(geometry, unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...extra,
  }), count);
  mesh.name = name;
  mesh.frustumCulled = false;       // it moves (CLAUDE.md)
  mesh.renderOrder = 6;             // with the sparks
  const black = new THREE.Color(0, 0, 0);
  // Seeded, so `instanceColor` exists before the first compile.
  for (let k = 0; k < count; k++) mesh.setColorAt(k, black);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  fill(mesh, 0);
  return skipWhenEmpty(mesh);
}

/** A comma of a ghost, two round eyes, and the cap it was wearing. Faces +Z, which is turned to the camera. */
function soulGeometry() {
  const paint = (geometry, colour) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(flat.attributes)) if (name !== 'position') flat.deleteAttribute(name);
    const c = new THREE.Color(colour);
    const rgb = new Float32Array(flat.attributes.position.count * 3);
    for (let k = 0; k < rgb.length; k += 3) rgb.set([c.r, c.g, c.b], k);
    flat.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    return flat;
  };
  const body = [[0.02, -1.25], [0.12, -1], [0.3, -0.65], [0.5, -0.25], [0.58, 0.1], [0.5, 0.42], [0.28, 0.62], [0.001, 0.7]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const lathe = new THREE.LatheGeometry(body, 20);
  // The tail curls off to one side.
  const { position } = lathe.attributes;
  for (let k = 0; k < position.count; k++) {
    const down = Math.max(0, -0.1 - position.getY(k));
    position.setX(k, position.getX(k) + 0.55 * down * down);
  }
  const parts = [paint(lathe, PALETTE.spookSoul)];
  for (const x of [-0.2, 0.2]) {
    parts.push(paint(new THREE.SphereGeometry(1, 12, 8).scale(0.11, 0.17, 0.08).translate(x, 0.12, 0.53), PALETTE.spookEye));
  }
  parts.push(paint(new THREE.SphereGeometry(0.09, 10, 8).translate(0, -0.18, 0.54), PALETTE.spookEye));
  parts.push(paint(new THREE.CylinderGeometry(0.52, 0.4, 0.24, 18).translate(0, 0.68, 0), PALETTE.policeBody));
  parts.push(paint(new THREE.CylinderGeometry(0.42, 0.46, 0.07, 18).translate(0, 0.52, 0.12), PALETTE.spookEye));
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  return merged;
}

export function createSpookFx({ scene, taxi, rng }) {
  // Bright at the leading edge and trailing off behind it, whichever way it is going.
  const ring = vertexLevels(new THREE.RingGeometry(0.72, 1, 72, 8), (r) => Math.min(1, (1 - r) / 0.03) * Math.max(0, (r - 0.72) / 0.28) ** 2.2);
  ring.rotateX(-Math.PI / 2);
  const waveMesh = pool('spook-waves', ring, WAVES, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const moteMesh = pool('spook-motes', vertexLevels(new THREE.RingGeometry(0.001, 1, 18, 5), (r) => (1 - Math.min(1, r)) ** 2), MOTES);
  const soulMesh = skipWhenEmpty(inkAs(new THREE.InstancedMesh(soulGeometry(), unlitMaterial({ vertexColors: true }), SOULS), 'traffic'));
  soulMesh.name = 'spook-souls';
  soulMesh.frustumCulled = false;
  fill(soulMesh, 0);
  scene.add(waveMesh, moteMesh, soulMesh);

  const violet = new THREE.Color(PALETTE.spookGlow);
  const pale = new THREE.Color(PALETTE.spookOrb);
  const hot = new THREE.Color(PALETTE.spookFace);
  const HUES = [violet, violet, pale, hot];

  const waves = [];
  const motes = [];
  const souls = [];
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const flat = new THREE.Quaternion();
  const Z = new THREE.Vector3(0, 0, 1);
  const c = new THREE.Color();
  let ripple = 0;
  let shed = 0;
  let clock = 0;

  const wave = (x, z, from, to, life, level, follow = false) => {
    if (waves.length >= WAVES) waves.shift();
    waves.push({ x, z, from, to, life, level, follow, t: 0 });
  };
  const mote = (o) => {
    if (motes.length >= LOOSE) motes.shift();
    motes.push({ t: 0, drag: 2.4, fall: 0, suck: false, hue: HUES[rng.int(0, HUES.length - 1)], ...o });
  };
  /** Where the raised nose is open, in the world. */
  const mouth = (out) => out.set(taxi.x + Math.cos(taxi.yaw) * 1.4, ROAD_Y + 0.9, taxi.z - Math.sin(taxi.yaw) * 1.4);

  function spray(x, y, z, count, speed, up, size, life) {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + rng.jitter(0.3);
      const v = speed * rng.range(0.35, 1);
      mote({ x, y, z, vx: Math.cos(a) * v, vy: up * rng.range(0.3, 1), vz: Math.sin(a) * v, size: size * rng.range(0.5, 1), life: life * rng.range(0.6, 1), fall: 14 });
    }
  }

  return {
    meshes: [{ mesh: waveMesh, kind: 'ring' }, { mesh: moteMesh, kind: 'soul' }],
    state: { waves, motes, souls },

    /** The pill has been driven through. */
    take(x, z) {
      wave(x, z, 1, WAVE_FAR, 1.1, 0.62);
      wave(x, z, 0.5, WAVE_FAR * 0.5, 0.95, 0.35);
      wave(x, z, 0.5, 9, 0.45, 0.7);
      mote({ x, y: 1.5, z, vx: 0, vy: 0, vz: 0, size: 6.5, life: 0.2, hue: pale });
      spray(x, 1.5, z, 46, 24, 15, 0.85, 0.95);
    },
    /** A cop has just turned: a pop of light round it. */
    turn(x, z) {
      wave(x, z, 0.8, 5, 0.5, 0.6);
      spray(x, 1.3, z, 10, 9, 9, 0.5, 0.6);
    },
    /** The nose is up over a cop at (x, z): everything round it is breathed in. */
    bite(x, z) {
      wave(taxi.x, taxi.z, 8, 1.2, 0.32, 0.6, true);
      for (let k = 0; k < 24; k++) {
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(2, 6);
        mote({ x: x + Math.cos(a) * r, y: rng.range(0.4, 3.2), z: z + Math.sin(a) * r, vx: 0, vy: 0, vz: 0, size: rng.range(0.3, 0.6), life: rng.range(0.22, 0.4), suck: true });
      }
    },
    /** ...and shut. */
    slam(x, z) {
      wave(x, z, 1, 10, 0.5, 0.75);
      mote({ x, y: 1, z, vx: 0, vy: 0, vz: 0, size: 3.6, life: 0.14, hue: pale });
      spray(x, 0.8, z, 30, 17, 13, 0.85, 0.75);
      if (souls.length >= SOULS) souls.shift();
      souls.push({ t: 0, x: taxi.x, z: taxi.z, side: rng.chance(0.5) ? 1 : -1 });
    },

    /** `pill`: { x, y, z, grown } while it floats. `power`: 0..1, how hard the taxi is shedding light. */
    update(dt, pill, power) {
      clock += dt;
      if (pill) {
        ripple -= dt;
        if (ripple <= 0) { ripple = 0.75; wave(pill.x, pill.z, 0.8, 6.5, 1.5, 0.5); }
        shed -= dt;
        if (shed <= 0) {
          shed = 0.09;
          const a = rng.range(0, Math.PI * 2);
          mote({ x: pill.x + Math.cos(a) * 1.9, y: 0.2, z: pill.z + Math.sin(a) * 1.9, vx: 0, vy: rng.range(2, 4), vz: 0, drag: 0.4, size: rng.range(0.2, 0.4), life: 0.95 });
        }
      } else if (power > 0) {
        shed -= dt;
        if (shed <= 0) {
          shed = 0.035 / power;
          mote({
            x: taxi.x - Math.cos(taxi.yaw) * 1.6 + rng.jitter(1), y: rng.range(0.4, 1.8), z: taxi.z + Math.sin(taxi.yaw) * 1.6 + rng.jitter(1),
            vx: rng.jitter(1), vy: rng.range(0.5, 2.5), vz: rng.jitter(1), size: rng.range(0.25, 0.5), life: rng.range(0.4, 0.8),
          });
        }
      }

      let n = 0;
      for (let k = waves.length - 1; k >= 0; k--) {
        const w = waves[k];
        w.t += dt;
        if (w.t >= w.life) { waves.splice(k, 1); continue; }
        const u = w.t / w.life;
        const r = w.from + (w.to - w.from) * (w.to > w.from ? 1 - (1 - u) ** 2.2 : u * u);
        const x = w.follow ? taxi.x : w.x;
        const z = w.follow ? taxi.z : w.z;
        waveMesh.setMatrixAt(n, m.compose(p.set(x, ROAD_Y + 0.06, z), flat, s.set(r, 1, r)));
        const level = w.level * (w.to > w.from ? (1 - u) ** 1.3 : Math.min(1, u * 3));
        waveMesh.setColorAt(n++, c.copy(violet).lerp(pale, 0.35).multiplyScalar(level));
      }
      fill(waveMesh, n);

      n = 0;
      const dot = (x, y, z, size, hue, level) => {
        moteMesh.setMatrixAt(n, m.compose(p.set(x, y, z), BILLBOARD, s.setScalar(size)));
        moteMesh.setColorAt(n++, c.copy(hue).multiplyScalar(level));
      };
      if (pill) {
        const beat = 0.5 + 0.5 * Math.sin(clock * 5);
        dot(pill.x, pill.y, pill.z, (4 + 0.7 * beat) * pill.grown, violet, 0.34 + 0.14 * beat);
        // Three comets on tilted circles.
        for (let k = 0; k < COMETS; k++) {
          for (let j = 0; j < TAIL; j++) {
            const a = clock * 4.6 + (k * Math.PI * 2) / COMETS - j * 0.13;
            const lean = (k * Math.PI * 2) / COMETS;
            const r = 2.5 * pill.grown;
            const up = Math.sin(a) * 0.62;
            dot(pill.x + r * (Math.cos(a) * Math.cos(lean) - Math.sin(a) * 0.78 * Math.sin(lean)), pill.y + r * up,
              pill.z + r * (Math.cos(a) * Math.sin(lean) + Math.sin(a) * 0.78 * Math.cos(lean)),
              0.5 * (1 - j / TAIL), j ? pale : hot, (1 - j / TAIL) ** 1.5);
          }
        }
      }
      const open = mouth(new THREE.Vector3());
      for (let k = motes.length - 1; k >= 0; k--) {
        const o = motes[k];
        o.t += dt;
        if (o.t >= o.life) { motes.splice(k, 1); continue; }
        const u = o.t / o.life;
        if (o.suck) {
          const pull = 1 - Math.exp(-dt * (4 + 26 * u));
          o.x += (open.x - o.x) * pull; o.y += (open.y - o.y) * pull; o.z += (open.z - o.z) * pull;
        } else {
          const keep = Math.exp(-dt * o.drag);
          o.vx *= keep; o.vz *= keep; o.vy -= o.fall * dt;
          o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
          if (o.y < 0.15) { o.y = 0.15; o.vy = Math.abs(o.vy) * 0.4; }
        }
        dot(o.x, o.y, o.z, o.size * (o.suck ? 1 : 1 - 0.6 * u), o.hue, o.suck ? Math.min(1, u * 4) : 1 - u * u);
      }
      fill(moteMesh, n);

      n = 0;
      for (let k = souls.length - 1; k >= 0; k--) {
        const g = souls[k];
        g.t += dt;
        if (g.t >= SOUL_LIFE) { souls.splice(k, 1); continue; }
        const u = g.t / SOUL_LIFE;
        // Out of the roof with a pop, up in a widening wobble, and thinned to nothing at the top.
        const big = 1.25 * Math.min(1, g.t / 0.16) * (1 + 0.35 * Math.max(0, 1 - g.t / 0.3)) * (1 - smooth(Math.max(0, (u - 0.7) / 0.3)));
        const sway = Math.sin(g.t * 7) * (0.3 + u * 0.7) * g.side;
        // Stood off toward the camera, which moves nothing on screen: level with the taxi, its roof cut the face in two.
        p.set(sway, 0, 5).applyQuaternion(BILLBOARD);
        p.x += g.x; p.z += g.z; p.y += 3 + 8 * (1 - (1 - u) ** 1.6);
        q.setFromAxisAngle(Z, -0.28 * Math.cos(g.t * 7) * g.side).premultiply(BILLBOARD);
        soulMesh.setMatrixAt(n++, m.compose(p, q, s.setScalar(Math.max(0.001, big))));
      }
      fill(soulMesh, n);
    },

    reset() {
      waves.length = motes.length = souls.length = 0;
      for (const mesh of [waveMesh, moteMesh, soulMesh]) fill(mesh, 0);
    },
  };
}
