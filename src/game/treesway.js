import * as THREE from 'three';
import { attribute, exp, float, max, positionLocal, sin, step, uniform, vec3 } from 'three/tsl';
import { KERB_H } from '../city/ground.js';
import { GPU } from '../util/gpu.js';

// A tree the free-driven taxi goes through shakes (Tyler, 2026-12-02: "remove the collision
// detection on the trees in the park, because it doesn't feel good to like run into little poles,
// but it might be kind of fun to have the trees kind of like shake and wiggle as you go through
// them"). The trunks used to be posts in the free-drive collider (`?treesway=classic` keeps them).
//
// **A vertex shader on the meshes the trees are already in**, because those meshes are merged — every
// park tree is a few hundred vertices of the one props mesh, and its leaf cards are a few thousand of
// the one canopy-fuzz mesh — and pulling a tree out to move it would cost a draw call per tree. What
// makes it possible is the city entrance's anchor (`aEntry`, `stampEntry` in util/geo.js): every
// vertex of a park tree, trunk, crowns and leaf cards alike, carries its trunk's (x, z). So a shake is
// four numbers in a uniform — where, when, which way, how hard — and every vertex whose anchor is that
// trunk bends with it, nothing else.
//
// **The bend.** Each vertex moves sideways along the car's travel by `h²` times a damped sine, `h`
// its height above the kerb: the trunk's foot stays put, the crown goes furthest, and the curve
// between is a bend rather than a lean. `SWAY_K` is set so a 5-unit tree's top swings `SWAY_PEAK`
// at a gas-top hit (16 u/s), and Loco takes it past that to `STRENGTH_MAX` (main.js
// `driveThroughFoliage`). History of the number: 0.55 measured ~3 px at the first swing; 1.0 was
// ~5 px at the first swing (the sine's first crest is damped to 0.70 by the time it lands) and
// Tyler still asked for more (2026-12-05: "make the trees wiggle more when driving through em").
// 2.0 is ~11 px at the first crest, ~15 px under Loco.
//
// **A wiggle, not a pendulum.** Under the swing along the travel runs a smaller, quicker one across
// it (`CROSS_AMP` of the swing at `CROSS_RATIO` its frequency), so the crown traces a loop and
// reads as shaken rather than as a metronome. And the crown **dips** as it bends: each vertex drops
// by `|off|² / 2h`, the arc a fixed-length stem sweeps, so a 2-unit swing does not stretch the
// trunk into a shear — the top of a 5-unit tree comes down ~0.4 at the crest.
//
// **Up to `SLOTS` at once**, a ring of them: a car through a stand of trees kicks one a few tenths
// of a second apart, and a fifth overwrites the oldest, which has nearly rung out by then.
//
// **Not in the depth passes.** The shadow and the AO prepass draw the tree where it stands. At
// these amplitudes (a unit at the crown, gone in a second) the shadow under a shaking tree
// moving with it would be a dozen pixels nobody is looking at, against two more patched depth
// materials per mesh and the trap in CLAUDE.md about getting them wrong; the ground-contact AO is
// at the foot, which does not move.

const SLOTS = 4;
// How far a tree's top moves at full strength, units, for a tree `REF_H` tall; how fast it swings
// (rad/s, ~2.2 swings a second) and how fast it settles (1/s: e^-3.2 ≈ 4% left after a second).
// A bigger swing is slower: 11 rad/s is ~1.75 swings a second, and 2.6/s leaves 7% after a second,
// four or five visible swings.
const SWAY_PEAK = 2.0;
const REF_H = 5;
const SWAY_K = SWAY_PEAK / (REF_H * REF_H);
const SWAY_FREQ = 11;
const SWAY_DECAY = 2.6;
const CROSS_AMP = 0.3;
const CROSS_RATIO = 1.7;
/** The most `kick` takes: a Loco-top hit, against 1 at the gas top. */
export const STRENGTH_MAX = 1.35;
// How near a vertex's anchor has to be to a slot's tree to belong to it: anchors are exact copies
// of the trunk's coordinates, and two park trees are never this close (`TRUNK_GAP`, city/props.js).
const MATCH2 = 0.05 * 0.05;
// How long a slot is read after it fires, s — past this it is under 1% (e^-5.2) and skipped.
const LIFE = 2.0;

/** `?treesway=classic`: park trees are posts the car stops on, and nothing shakes. */
export const TREE_SWAY = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('treesway') !== 'classic';

export function createTreeSway(meshes) {
  const uTime = { value: 0 };
  // Per slot: (x, z, fired-at, strength) and (dirX, dirZ) — the car's travel when it went through.
  const uSway = { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 0, -99, 0)) };
  const uSwayDir = { value: Array.from({ length: SLOTS }, () => new THREE.Vector2(1, 0)) };
  let next = 0;

  const glsl = `
	{
		vec2 swayOff = vec2(0.0);
		float swayH = max(transformed.y - ${KERB_H.toFixed(4)}, 0.0);
		for (int i = 0; i < ${SLOTS}; i++) {
			vec4 w = uTreeSway[i];
			float age = uTreeSwayTime - w.z;
			vec2 dd = aEntry.xy - w.xy;
			if (age < 0.0 || age > ${LIFE.toFixed(2)} || dot(dd, dd) > ${MATCH2.toFixed(6)}) continue;
			vec2 dir = uTreeSwayDir[i];
			float amp = exp(-age * ${SWAY_DECAY.toFixed(2)}) * w.w * swayH * swayH * ${SWAY_K.toFixed(5)};
			swayOff += dir * (sin(age * ${SWAY_FREQ.toFixed(2)}) * amp)
				+ vec2(-dir.y, dir.x) * (sin(age * ${(SWAY_FREQ * CROSS_RATIO).toFixed(2)}) * amp * ${CROSS_AMP.toFixed(2)});
		}
		transformed.xz += swayOff;
		transformed.y -= 0.5 * dot(swayOff, swayOff) / max(swayH, 0.5);
	}`;

  // The node twin (WebGPU), on the same uniform objects: three reads a Vector4 uniform's value by
  // reference, so writing the slot is enough.
  const nodes = () => {
    const anchor = attribute('aEntry', 'vec3');
    const time = uniform(0).onRenderUpdate(() => uTime.value);
    const h = max(positionLocal.y.sub(KERB_H), 0);
    let off = vec3(0, 0, 0);
    for (let i = 0; i < SLOTS; i++) {
      const w = uniform(uSway.value[i]);
      const dir = uniform(uSwayDir.value[i]);
      const age = time.sub(w.z);
      const dx = anchor.x.sub(w.x);
      const dz = anchor.y.sub(w.y);
      const near = step(dx.mul(dx).add(dz.mul(dz)), float(MATCH2));
      const live = step(0, age).mul(step(age, LIFE));
      const amp = exp(age.mul(-SWAY_DECAY)).mul(w.w).mul(h).mul(h).mul(SWAY_K).mul(near).mul(live);
      const s = sin(age.mul(SWAY_FREQ)).mul(amp);
      const c = sin(age.mul(SWAY_FREQ * CROSS_RATIO)).mul(amp).mul(CROSS_AMP);
      off = off.add(vec3(dir.x.mul(s).sub(dir.y.mul(c)), 0, dir.y.mul(s).add(dir.x.mul(c))));
    }
    // The dip: the arc a stem of fixed length sweeps (see the header).
    const drop = off.x.mul(off.x).add(off.z.mul(off.z)).mul(0.5).div(max(h, 0.5));
    return vec3(off.x, drop.negate(), off.z);
  };

  let offNode = null;
  for (const mesh of meshes) {
    if (!mesh?.geometry?.attributes?.aEntry) continue;
    const material = mesh.material;
    if (material.isNodeMaterial || GPU) {
      offNode ??= nodes();
      // On top of whatever already moves it — the city's entrance, under `?entry=classic`.
      material.positionNode = (material.positionNode ?? positionLocal).add(offNode);
      material.needsUpdate = true;
      continue;
    }
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    material.customProgramCacheKey = () => `${prevKey ? prevKey.call(material) : ''}|tree-sway`;
    material.onBeforeCompile = (shader, renderer) => {
      if (prevCompile) prevCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, { uTreeSwayTime: uTime, uTreeSway: uSway, uTreeSwayDir: uSwayDir });
      // The entrance declares the anchor too when it is on; declared twice, the program fails.
      const declare = shader.vertexShader.includes('attribute vec3 aEntry;') ? '' : '\nattribute vec3 aEntry;';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${declare}\nuniform float uTreeSwayTime;`
          + `\nuniform vec4 uTreeSway[${SLOTS}];\nuniform vec2 uTreeSwayDir[${SLOTS}];`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>${glsl}`);
    };
    material.needsUpdate = true;
  }

  return {
    /**
     * Shake the tree whose trunk is at (x, z): along (dirX, dirZ), the car's travel, at `strength`
     * 0..`STRENGTH_MAX` of `SWAY_PEAK`. (x, z) must be the trunk's own coordinates, as `plantedCrowns` records them.
     */
    kick(x, z, dirX, dirZ, strength = 1) {
      const l = Math.hypot(dirX, dirZ) || 1;
      uSway.value[next].set(x, z, uTime.value, Math.min(strength, STRENGTH_MAX));
      uSwayDir.value[next].set(dirX / l, dirZ / l);
      next = (next + 1) % SLOTS;
    },
    update(dt) { uTime.value += dt; },
    /** Slots still ringing, for the checks. */
    live: () => uSway.value.filter((w) => uTime.value - w.z <= LIFE).length,
  };
}
