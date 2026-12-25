import * as THREE from 'three';
import { skipWhenEmpty } from '../util/emptypools.js';
import { color } from '../palette.js';
import { GPU } from '../util/gpu.js';
import { instanceAlpha } from '../util/gpunodes.js';

// Turf thrown off the taxi's tyres on a lawn — the park's answer to the squall's spray
// (game/spray.js) and the boost's dust, laid by `turfTyres` in main.js off the rear contact patches.
//
// Clods, not puffs. A lawn is the one surface in the city a tyre *tears*, and what says so is solid
// bits arcing off the tread and landing: torn sod (green on top, `turfClod`) and the soil under it
// (`turfSoil`), each a small lumpy chunk that tumbles through the air, hits the grass, skips once and
// lies there a moment before it fades. A puff of dust reads as dry road; a plume of water as rain;
// a chunk that lands and stays put is the only thing that reads as ground coming up.
//
// One InstancedMesh, one draw call, a ring buffer like the others. Colour per clod through
// `instanceColor`; alpha per clod through the same `aAlpha` patch the dust and the spray use, so the
// cache key can be theirs (the source is the same — see the customProgramCacheKey trap in CLAUDE.md).
//
// Sized against the camera: at play zoom a unit is ~7.7 px, so CLOD_SIZE's 0.25–0.5 is a 2–4 px
// chunk — the spray's droplets are 0.3 and that is about the least that reads as a thing rather than
// as noise. The odd DIVOT is twice that: one real lump of sod every few stamps is what makes the
// rest read as earth rather than as green confetti.
//
// Sized for the Loco top of 34 u/s: `turfTyres` stamps each rear tyre every TURF_STEP + 0.03·v
// (1.5 units there, ~23 stamps/s/tyre) at up to 5 clods and 7 blades a stamp, living ~1s — ~550
// alive at the very worst.
const MAX = 640;
const LIFE = [0.7, 1.2];
const CLOD_SIZE = [0.25, 0.5];
const DIVOT_CHANCE = 0.12;
const DIVOT_SCALE = 1.6;
const GRAVITY = 17;
const BOUNCE = 0.28;       // of the landing speed, back up, once
const FRICTION = 0.25;     // of the ground speed kept across that bounce
const FADE = 0.35;         // the last third of a life fades; before that a clod is solid
const SQUASH = 0.7;
// Clippings: torn grass, mixed in with the clods (Tyler, 2026-12-24: "it looks more like mud, can
// we mix in some green grass too?"). The first cut threw only sod and soil, and at play zoom a
// brown lump reads as mud whatever colour its top is. A blade is a long thin sliver in the lawn's
// own bright greens that catches the air: light gravity, heavy drag and a fast tumble, so it
// flutters down behind the car instead of arcing like a stone. BLADES_PER_CLOD of them a stamp,
// and only SOIL_SHARE of the clods are bare soil, so a plume reads green first.
const BLADE_LEN = [0.55, 0.9];
const BLADES_PER_CLOD = 1.5;
const BLADE_GRAVITY = 7;
const BLADE_DRAG = 3;
const BLADE_LIFE = [0.8, 1.4];
const SOIL_SHARE = 0.3;

export function createTurf(scene, rng) {
  // Detail 1 and smooth-lit: a clod is a lump, not a gem (the house rule is soft normals on
  // anything that is not a deliberate box corner). Each clod's three scales are drawn apart, so no
  // two are the same lump.
  const geometry = new THREE.IcosahedronGeometry(0.5, 1);
  const alphas = new Float32Array(MAX);
  geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1));

  const material = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n\tgl_FragColor.a *= vAlpha;');
  };
  if (GPU) instanceAlpha(material);

  const mesh = skipWhenEmpty(new THREE.InstancedMesh(geometry, material, MAX));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.name = 'turf';
  mesh.renderOrder = 3;      // with the dust and the spray: above the marks, below the cars
  mesh.frustumCulled = false;
  scene.add(mesh);

  const SOD = color('turfClod');
  const SOIL = color('turfSoil');
  const MUD = color('turfMud');
  const BLADE = [color('turfBlade'), color('turfBladeLight'), color('park')];
  const hue = new THREE.Color();

  const life = new Float32Array(MAX);
  const span = new Float32Array(MAX);
  const px = new Float32Array(MAX);
  const py = new Float32Array(MAX);
  const pz = new Float32Array(MAX);
  const vx = new Float32Array(MAX);
  const vy = new Float32Array(MAX);
  const vz = new Float32Array(MAX);
  const rx = new Float32Array(MAX);
  const ry = new Float32Array(MAX);
  const rz = new Float32Array(MAX);
  const wx = new Float32Array(MAX);
  const wz = new Float32Array(MAX);
  const sx = new Float32Array(MAX);
  const sy = new Float32Array(MAX);
  const sz = new Float32Array(MAX);
  const floor = new Float32Array(MAX);
  const bounced = new Uint8Array(MAX);
  const blade = new Uint8Array(MAX);     // 1 a clipping, 0 a clod

  const dummy = new THREE.Object3D();
  for (let slot = 0; slot < MAX; slot++) {
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    mesh.setMatrixAt(slot, dummy.matrix);
    mesh.setColorAt(slot, SOD);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

  let next = 0;

  /**
   * One stamp of turf off a tyre at (x, z) on a lawn at height `y`, for a car heading `yaw` at
   * `speed` u/s. `amount` (0..~1.5) is how hard the tyre is tearing — speed, and more for a slide or
   * the Loco — and scales the count and the throw together. `side` is −1/+1 for which tyre, so each
   * fans outward. `wet` (0..1) is how soaked the lawn is: a squall turns the soil to mud, darker and
   * heavier, thrown lower.
   */
  function add(x, z, yaw, speed, amount, side = 0, y = 0, wet = 0) {
    if (amount <= 0) return;
    const fx = Math.cos(yaw), fz = -Math.sin(yaw);
    const ox = Math.sin(yaw), oz = Math.cos(yaw);
    // What the clod keeps of the car's own speed: it leaves the tread moving with the car, then is
    // thrown back off it — the spray's arrangement, so a plume trails the wheel instead of hanging.
    const keep = speed * 0.4;
    const count = Math.max(1, Math.round(1 + 2.6 * amount));
    for (let n = 0; n < count; n++) {
      const slot = next;
      next = (next + 1) % MAX;
      span[slot] = life[slot] = rng.range(LIFE[0], LIFE[1]);
      px[slot] = x + rng.jitter(0.2);
      py[slot] = y + 0.12;
      pz[slot] = z + rng.jitter(0.2);
      const back = rng.range(1.5, 4.5) * (0.5 + 0.6 * amount);
      const out = side * rng.range(0.2, 1.6) + rng.jitter(0.6);
      vx[slot] = fx * (keep - back) + ox * out;
      vz[slot] = fz * (keep - back) + oz * out;
      vy[slot] = rng.range(3.2, 6.5) * (0.55 + 0.45 * Math.min(1.3, amount)) * (1 - 0.3 * wet);
      rx[slot] = rng.range(0, Math.PI * 2);
      ry[slot] = rng.range(0, Math.PI * 2);
      rz[slot] = rng.range(0, Math.PI * 2);
      wx[slot] = rng.jitter(14);
      wz[slot] = rng.jitter(14);
      const s = rng.range(CLOD_SIZE[0], CLOD_SIZE[1]) * (rng.chance(DIVOT_CHANCE) ? DIVOT_SCALE : 1);
      sx[slot] = s * rng.range(0.8, 1.25);
      sy[slot] = s * SQUASH * rng.range(0.8, 1.2);
      sz[slot] = s * rng.range(0.8, 1.25);
      floor[slot] = y;
      bounced[slot] = 0;
      alphas[slot] = 1;
      blade[slot] = 0;
      // Mostly sod, some of the soil under it; the wetter the lawn, the more of both is mud.
      hue.copy(rng.chance(SOIL_SHARE) ? SOIL : SOD).lerp(MUD, wet * 0.7);
      mesh.setColorAt(slot, hue);
    }
    const blades = Math.round(count * BLADES_PER_CLOD);
    for (let n = 0; n < blades; n++) {
      const slot = next;
      next = (next + 1) % MAX;
      span[slot] = life[slot] = rng.range(BLADE_LIFE[0], BLADE_LIFE[1]);
      px[slot] = x + rng.jitter(0.3);
      py[slot] = y + 0.15;
      pz[slot] = z + rng.jitter(0.3);
      const back = rng.range(1.0, 3.5) * (0.5 + 0.6 * amount);
      const out = side * rng.range(0.3, 2.0) + rng.jitter(0.9);
      vx[slot] = fx * (keep - back) + ox * out;
      vz[slot] = fz * (keep - back) + oz * out;
      vy[slot] = rng.range(2.5, 5.5) * (0.6 + 0.4 * Math.min(1.3, amount));
      rx[slot] = rng.range(0, Math.PI * 2);
      ry[slot] = rng.range(0, Math.PI * 2);
      rz[slot] = rng.range(0, Math.PI * 2);
      wx[slot] = rng.jitter(22);
      wz[slot] = rng.jitter(22);
      const len = rng.range(BLADE_LEN[0], BLADE_LEN[1]);
      sx[slot] = len;
      sy[slot] = 0.06;
      sz[slot] = len * rng.range(0.16, 0.24);
      floor[slot] = y;
      bounced[slot] = 1;      // a blade settles, it does not skip
      blade[slot] = 1;
      alphas[slot] = 1;
      hue.copy(BLADE[rng.int(0, BLADE.length - 1)]).lerp(MUD, wet * 0.35);
      mesh.setColorAt(slot, hue);
    }
    mesh.instanceColor.needsUpdate = true;
  }

  function update(dt) {
    for (let slot = 0; slot < MAX; slot++) {
      if (life[slot] <= 0) continue;
      life[slot] -= dt;
      const t = 1 - Math.max(0, life[slot]) / span[slot];

      const flying = py[slot] > floor[slot] + 0.001 || vy[slot] > 0;
      if (flying) {
        if (blade[slot]) {
          vy[slot] -= BLADE_GRAVITY * dt;
          const k = Math.exp(-BLADE_DRAG * dt);
          vx[slot] *= k;
          vz[slot] *= k;
          // Terminal speed, so it flutters rather than drops.
          if (vy[slot] < -2.2) vy[slot] = -2.2;
        } else {
          vy[slot] -= GRAVITY * dt;
        }
        px[slot] += vx[slot] * dt;
        py[slot] += vy[slot] * dt;
        pz[slot] += vz[slot] * dt;
        rx[slot] += wx[slot] * dt;
        rz[slot] += wz[slot] * dt;
        // Earth lands. One skip, then it lies where it fell.
        if (py[slot] <= floor[slot]) {
          py[slot] = floor[slot];
          if (!bounced[slot] && vy[slot] < -2) {
            bounced[slot] = 1;
            vy[slot] = -vy[slot] * BOUNCE;
            vx[slot] *= FRICTION;
            vz[slot] *= FRICTION;
            wx[slot] *= 0.4;
            wz[slot] *= 0.4;
          } else {
            vy[slot] = 0;
            vx[slot] = 0;
            vz[slot] = 0;
          }
        }
      }

      dummy.position.set(px[slot], py[slot] + sy[slot] * 0.35, pz[slot]);
      dummy.rotation.set(rx[slot], ry[slot], rz[slot]);
      dummy.scale.set(sx[slot], sy[slot], sz[slot]);
      alphas[slot] = Math.min(1, (1 - t) / FADE);
      if (life[slot] <= 0) {
        dummy.scale.setScalar(0);
        alphas[slot] = 0;
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(slot, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
  }

  function live() {
    let n = 0;
    for (let slot = 0; slot < MAX; slot++) if (life[slot] > 0) n += 1;
    return n;
  }

  function clear() {
    life.fill(0);
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    for (let slot = 0; slot < MAX; slot++) { mesh.setMatrixAt(slot, dummy.matrix); alphas[slot] = 0; }
    mesh.instanceMatrix.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
  }

  return { mesh, add, update, live, clear };
}
