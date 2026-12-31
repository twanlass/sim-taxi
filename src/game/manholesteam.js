import * as THREE from 'three';
import { color } from '../palette.js';
import { RIGHT } from './camera.js';
import { COVER_Y, COVER_R } from '../city/manholes.js';
import { GPU } from '../util/gpu.js';
import {
  Fn, attribute, clamp, dot, float, floor, fract, length, materialColor, materialEmissive, materialOpacity,
  max, mix, pow, sin, smoothstep, sqrt, uniform, varying, vec2,
} from 'three/tsl';

// Steam out of a few of the manhole covers (city/manholes.js marks which, `spot.steam`): the New York
// street, a white plume curling up out of the road and leaning off downwind (Tyler, 2026-10-24: "a
// few of them actually have some steam coming out of them, so it feels very much like New York").
//
// **One quad per plume, and the plume is all shader** (Tyler prefers an effect drawn in a shader to
// one built out of geometry). Each vent is one quad standing on its cover, and the fragment shader
// draws the steam inside it as `PUFFS` soft round puffs on a staggered loop: each born on the lid,
// rising fast and slowing, growing, drifting off downwind and fading, with a noisy rim that churns
// as it climbs, lit a step brighter on top than underneath. Plus a constant puff sitting on the lid.
// The first cut was a continuous column of domain-warped fbm instead, and it did not read as steam
// in this game: the smooth foot looked like a cone of light standing on the lid, and the wisps at
// the top, half transparent over a dark road, came out the grey of smoke. Puffs are the game's own
// language for smoke and dust (game/fire.js, game/dust.js), and a round white blob reads at 40pt.
//
// **The quad stands in the plane of `RIGHT` and world up.** The view never rotates, so the quad is
// fixed rather than turned to face the camera every frame; it is 33° off the screen plane (the
// camera's elevation), which foreshortens it by cos 33° = 0.84 and costs nothing else. It stands on
// the lid's near edge (`TOWARD_CAMERA`), so anything down-screen of the cover hides the plume's foot
// as it hides the lid, and a building up-screen of it is behind the steam.
//
// **The taxi parts it.** Driving through a vent kicks the plume (`aKick`): the foot tears open and
// the column is thrown sideways in the direction the car was going across the screen, then it closes
// back up over a second and a half. Only the taxi: the cars are background, and every car through
// every junction would keep all three permanently broken.
//
// **The burger joint's kitchen vent wears the same plume** (`createVentSmoke`): the same shader on a smaller
// quad stood on the shaft's mouth, in a colour of its own. A spot's `y`, `out`, `w` and `h` are what differ.
//
// Lit (Lambert) so it dims at dusk with everything else; transparent, so the AO prepass leaves it out
// (`markOccluder` refuses a transparent mesh) and so it casts no shadow. Unmarked for bloom. No
// backticks in the shader literals — see CLAUDE.md.

// World units. 6.5 × 5 read as a wisp at phone play zoom (about 40pt tall, the bright part half
// that); 8.5 tall puts the plume up past the second storey of the building beside it, which is
// what a New York vent looks like. Taller than the L's deck at 6.4, which is why vents avoid it.
export const PLUME_H = 8.5;
export const PLUME_W = 7;     // wide enough for the lean and the widest billow
const BASE_U = 0.35;          // where across the quad the cover sits; the rest is room for the lean
const LEAN = 2.4;             // units the top drifts downwind
// How high a wisp climbs before it is gone. 0.72 of PLUME_H at first (6.1), which stacked the
// puffs into a column and read as a chimney; wisps hang about the height of a car's roof and a half.
const WISP_RISE = 3.4;
const PUFFS = 12;             // puffs in the air at once, per plume
const PUFF_LIFE = 3.6;        // seconds from the lid to gone
// 0.92 at first, and at phone play zoom it read as solid white beads standing in the street
// (Tyler, 2026-10-25: "tone it down"). The wisps are thin enough on their own that 0.55 left them
// a grey smudge; 0.7 keeps them white where they are thick and lets the road through the rest.
const OPACITY = 0.7;
// Steam scatters light rather than being lit like a wall. With Lambert alone a plume out of the sun
// came out the same grey as the road under it and all but vanished in the first render. So it is
// mostly self-lit, at full white — the sun adds a little (`LIT`) — and the glow comes down after
// dark (`update`'s `dark`), or three white plumes would stand in a night street like lamps.
const GLOW = 0.8;   // 1.1 at first: blown out to flat white in the sun
const GLOW_NIGHT = 0.5;
const LIT = 0.5;
// The taxi: how close counts as through the plume, how fast it has to be going, and how long the
// tear takes to close.
const KICK_REACH = 2.6;
const KICK_SPEED = 2;
const KICK_HEAL = 1.5;

// Stood on the cover's centre, the quad's foot cut the lid in half on screen: the near half of the
// disc is down-screen of the line the quad stands on, so nothing on the quad can cover it. Standing
// it on the lid's near edge instead puts the whole lid up-screen of the foot.
const TOWARD_CAMERA = new THREE.Vector3(1, 0, 1).normalize();

/** One quad per venting spot, wound to face the camera. Exported for the probe's winding check. */
export function steamGeometry(spots, wind = 1) {
  const pos = [], uv = [], seed = [], kick = [];
  const up = new THREE.Vector3(0, 1, 0);
  const corner = new THREE.Vector3();
  spots.forEach((s, n) => {
    const at = (u, v) => {
      corner.set(s.x, s.y ?? COVER_Y + 0.01, s.z)
        .addScaledVector(TOWARD_CAMERA, s.out ?? COVER_R)
        .addScaledVector(RIGHT, wind * (u - BASE_U) * PLUME_W * (s.w ?? 1))
        .addScaledVector(up, v * PLUME_H * (s.h ?? 1));
      pos.push(corner.x, corner.y, corner.z);
      uv.push(u, v);
      seed.push(n * 1.618 + s.x * 0.013 + s.z * 0.007);
      kick.push(0, 0);
    };
    // bottom-left, bottom-right, top-right; bottom-left, top-right, top-left. RIGHT × up is (1, 0, 1)
    // over √2, which is toward the camera, so this is counter-clockwise from where the camera sits —
    // unless the wind flips RIGHT, in which case the order flips with it.
    const quad = wind > 0
      ? [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]
      : [[0, 0], [1, 1], [1, 0], [0, 0], [0, 1], [1, 1]];
    for (const [u, v] of quad) at(u, v);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPlume', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  geo.setAttribute('aKick', new THREE.Float32BufferAttribute(kick, 2));
  // Lit as if facing half up and half toward the camera, so a plume in the sun reads bright without
  // going flat white, and dims with the sun.
  const normals = [];
  const nrm = new THREE.Vector3(1, 1.4, 1).normalize();
  for (let k = 0; k < pos.length / 3; k++) normals.push(nrm.x, nrm.y, nrm.z);
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

const STEAM_COMMON = /* glsl */ `
varying vec2 vPlume;
varying float vSeed;
varying vec2 vKick;
uniform float uSteamTime;
float steamHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float steamNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(steamHash(i), steamHash(i + vec2(1.0, 0.0)), u.x),
             mix(steamHash(i + vec2(0.0, 1.0)), steamHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float steamShade;
`;

/**
 * The patch below as nodes, for WebGPURenderer: the same puffs, term for term, with the loop
 * unrolled here rather than in the shader. Set on the Lambert itself (three copies node
 * properties across when it converts a built-in material), so `update` goes on writing
 * `material.emissive` and the time uniform as it always has.
 */
function steamNodes(material, uniforms) {
  const hash = Fn(([q]) => fract(sin(dot(q, vec2(127.1, 311.7))).mul(43758.5453)));
  const noise = Fn(([q]) => {
    const i = floor(q);
    const f = fract(q);
    const u = f.mul(f).mul(float(3).sub(f.mul(2)));
    return mix(
      mix(hash(i), hash(i.add(vec2(1, 0))), u.x),
      mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), u.x),
      u.y,
    );
  });
  const plume = varying(attribute('aPlume', 'vec2'));
  const seed = varying(attribute('aSeed', 'float'));
  const kick = varying(attribute('aKick', 'vec2'));
  const time = uniform(0).onRenderUpdate(() => uniforms.uSteamTime.value);
  // One Fn, so the running `cover` and `shade` have a stack to be assigned on. x: shade, y: alpha.
  const steam = Fn(() => {
  const t = time.add(seed.mul(37)).toVar();
  const p = vec2(plume.x.sub(BASE_U).mul(PLUME_W), plume.y.mul(PLUME_H)).toVar();
  const breath = sin(t.mul(0.55)).mul(0.12).add(sin(t.mul(1.7).add(1.3)).mul(0.08)).add(0.8);
  const cover = float(0).toVar();
  const shade = float(0).toVar();
  const lay = (a, lit) => {
    shade.addAssign(lit.mul(a).mul(float(1).sub(cover)));
    cover.addAssign(a.mul(float(1).sub(cover)));
  };
  for (let k = 0; k < PUFFS; k++) {
    const cyc = t.mul(1 / PUFF_LIFE).add(k / PUFFS).add(hash(vec2(k, seed)).mul(0.13)).toVar();
    const f = fract(cyc).toVar();
    const gen = floor(cyc);
    const gust = hash(vec2(gen.mul(13).add(k), seed.add(1)));
    const drift = hash(vec2(gen.mul(7).add(k), seed.add(2))).sub(0.5);
    const rise = float(1).sub(pow(float(1).sub(f), 1.4)).toVar();
    const y = rise.mul(WISP_RISE).add(0.25);
    const h = y.div(PLUME_H);
    const x = pow(rise, 1.2).mul(LEAN).add(drift.mul(1.6).mul(rise))
      .add(rise.mul(0.5).mul(sin(t.mul(0.9).add(k * 2.4))))
      .add(kick.x.mul(kick.y).mul(1.8).mul(sqrt(rise)));
    const r = mix(0.55, 1.7, pow(f, 0.7)).mul(kick.x.mul(0.3).add(1));
    const d = p.sub(vec2(x, y)).div(vec2(r.mul(mix(1.0, 1.5, f)), r.mul(mix(0.8, 0.45, f)))).toVar();
    const rim = noise(p.mul(1.9).add(vec2(k * 7.3, t.mul(-0.8).add(k * 3.1)))).sub(0.5).mul(0.7);
    const a = float(1).sub(smoothstep(0.0, 1.0, length(d).add(rim)))
      .mul(smoothstep(0.0, 0.08, f)).mul(float(1).sub(smoothstep(0.1, 0.85, f))).mul(mix(0.35, 0.8, gust))
      .mul(float(1).sub(kick.x.mul(0.9).mul(float(1).sub(smoothstep(0.15, 0.55, h)))));
    lay(a.toVar(), clamp(d.y.mul(0.45).add(0.55), 0.0, 1.0));
  }
  const dl = p.sub(vec2(0.0, 0.45)).div(vec2(0.85, 0.55));
  const foot = float(1).sub(smoothstep(0.2, 1.0, length(dl))).mul(0.45).mul(float(1).sub(kick.x.mul(0.9)));
  lay(foot.toVar(), float(0.8));
  return vec2(mix(0.78, 1.0, shade.div(max(cover, 1e-3))), cover.mul(breath).mul(OPACITY));
  })();
  material.colorNode = materialColor.mul(steam.x);
  material.emissiveNode = materialEmissive.mul(steam.x);
  material.opacityNode = materialOpacity.mul(steam.y);
  material.userData.ported = true;
}

function patchSteam(material, uniforms) {
  if (GPU) steamNodes(material, uniforms);
  material.customProgramCacheKey = () => 'manhole-steam';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const inject = (source, chunk, replacement) => {
      if (!source.includes(chunk)) throw new Error(`manholesteam: no ${chunk} in the shader`);
      return source.replace(chunk, replacement);
    };
    shader.vertexShader = inject(shader.vertexShader, '#include <common>', `#include <common>
attribute vec2 aPlume;
attribute float aSeed;
attribute vec2 aKick;
varying vec2 vPlume;
varying float vSeed;
varying vec2 vKick;`);
    shader.vertexShader = inject(shader.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
vPlume = aPlume;
vSeed = aSeed;
vKick = aKick;`);
    shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', `#include <common>
${STEAM_COMMON}`);
    shader.fragmentShader = inject(shader.fragmentShader, '#include <alphamap_fragment>', `#include <alphamap_fragment>
{
  float t = uSteamTime + vSeed * 37.0;
  // In world units: x across the quad from the cover's centre (downwind positive), y up.
  vec2 p = vec2((vPlume.x - ${BASE_U.toFixed(3)}) * ${PLUME_W.toFixed(2)}, vPlume.y * ${PLUME_H.toFixed(2)});
  // The vent breathes: a slow swell and a quicker flutter, never below 0.6.
  float breath = 0.8 + 0.12 * sin(t * 0.55) + 0.08 * sin(t * 1.7 + 1.3);
  float cover = 0.0;   // how much of the pixel the plume covers, 0..1
  float shade = 0.0;   // ...and how lit, weighted by that cover
  // The puffs: each one born on the lid, rising fast and slowing, growing, drifting off downwind
  // and fading, on a loop staggered so one leaves every 1/PUFFS of a cycle.
  for (int k = 0; k < ${PUFFS}; k++) {
    float fk = float(k);
    float cyc = t * ${(1 / PUFF_LIFE).toFixed(4)} + fk / ${PUFFS}.0 + 0.13 * steamHash(vec2(fk, vSeed));
    float f = fract(cyc);
    // Each time a slot comes round it draws its own strength and sideways drift, so the vent
    // gusts: some puffs barely there, and never a steady procession up one line. A tall, regular
    // column of round puffs is what read as a chimney (Tyler, 2026-10-25).
    float gen = floor(cyc);
    float gust = steamHash(vec2(fk + gen * 13.0, vSeed + 1.0));
    float drift = steamHash(vec2(fk + gen * 7.0, vSeed + 2.0)) - 0.5;
    // Low: wisps stay in the street rather than climbing past the second storey.
    float rise = 1.0 - pow(1.0 - f, 1.4);
    float y = 0.25 + rise * ${WISP_RISE.toFixed(2)};
    float h = y / ${PLUME_H.toFixed(2)};
    float x = ${LEAN.toFixed(2)} * pow(rise, 1.2) + drift * 1.6 * rise
      + 0.5 * rise * sin(fk * 2.4 + t * 0.9)
      + vKick.x * vKick.y * 1.8 * sqrt(rise);
    // Flattened as they rise and spread: a wisp is a streak lying across the wind, not a ball.
    float r = mix(0.55, 1.7, pow(f, 0.7)) * (1.0 + 0.3 * vKick.x);
    vec2 d = (p - vec2(x, y)) / vec2(r * mix(1.0, 1.5, f), r * mix(0.8, 0.45, f));
    // Torn edges: noise in the radius, turning with the puff so the edge churns as it climbs.
    float rim = (steamNoise(p * 1.9 + vec2(fk * 7.3, fk * 3.1 - t * 0.8)) - 0.5) * 0.7;
    float a = 1.0 - smoothstep(0.0, 1.0, length(d) + rim);
    a *= smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(0.1, 0.85, f)) * mix(0.35, 0.8, gust);
    // The taxi tears the low puffs away.
    a *= 1.0 - 0.9 * vKick.x * (1.0 - smoothstep(0.15, 0.55, h));
    // Lit from above: the top of a puff is the bright side, its underside a step greyer.
    float lit = clamp(0.55 + 0.45 * d.y, 0.0, 1.0);
    shade += lit * a * (1.0 - cover);
    cover += a * (1.0 - cover);
  }
  // The thick of it sitting on the lid, which is what says it is coming out of the cover.
  // Centred over the lid as the screen sees it: the lid's far edge is 2 COVER_R behind the quad,
  // which climbs to 0.78 of a unit up the quad at this camera's 33 degrees.
  vec2 dl = (p - vec2(0.0, 0.45)) / vec2(0.85, 0.55);
  float foot = (1.0 - smoothstep(0.2, 1.0, length(dl))) * 0.45 * (1.0 - 0.9 * vKick.x);
  shade += 0.8 * foot * (1.0 - cover);
  cover += foot * (1.0 - cover);
  diffuseColor.a *= cover * breath * ${OPACITY.toFixed(2)};
  steamShade = mix(0.78, 1.0, shade / max(cover, 1e-3));
  diffuseColor.rgb *= steamShade;
}`);
    // The glow is most of the colour, so it takes the shading too.
    shader.fragmentShader = inject(shader.fragmentShader, '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance *= steamShade;`);
  };
  material.needsUpdate = true;
  return material;
}

/** The plume's material, in `tint`. One program for all of them: the key is the same and so is the source. */
function plumeMaterial(tint, uniforms) {
  return patchSteam(new THREE.MeshLambertMaterial({
    color: tint.clone().multiplyScalar(LIT), emissive: tint.clone().multiplyScalar(GLOW),
    transparent: true, depthWrite: false,
  }), uniforms);
}

/**
 * Smoke out of a chimney or a kitchen vent whose mouth is at `at`, on the wind the manholes' steam leans on.
 * The mesh stands at the mouth, so the city's entrance can grow it there (`objects`, game/cityentry.js).
 */
export function createVentSmoke(scene, at, { wind = 1, tint = color('burgerSmoke'), clock = 0 } = {}) {
  const uniforms = { uSteamTime: { value: clock } };
  const material = plumeMaterial(tint, uniforms);
  // Narrower and stretched taller than a manhole's: this one is meant to read as a chimney.
  const mesh = new THREE.Mesh(steamGeometry([{ x: 0, y: 0, z: 0, out: 0, w: 0.8, h: 1.35 }], wind), material);
  mesh.name = 'burger-smoke';
  mesh.position.set(at.x, at.y, at.z);
  mesh.renderOrder = 5;
  scene.add(mesh);
  return {
    mesh,
    /** `dark` is 0 in daylight and 1 at full night. */
    update(dt, dark = 0) {
      uniforms.uSteamTime.value += dt;
      material.emissive.copy(tint).multiplyScalar(GLOW + (GLOW_NIGHT - GLOW) * dark);
    },
  };
}

/**
 * @param scene  where the plumes go
 * @param spots  the cover plan (`manholes.userData.spots`); only those with `steam` vent
 * @param rng    its own stream: which way the wind leans them
 */
export function createManholeSteam(scene, spots, rng) {
  const vents = (spots ?? []).filter((s) => s.steam);
  const wind = rng.chance(0.5) ? 1 : -1;
  if (vents.length === 0) return { mesh: null, vents, wind, update: () => {} };
  const uniforms = { uSteamTime: { value: rng.next() * 100 } };
  const geo = steamGeometry(vents, wind);
  const steamColor = color('steam');
  const material = plumeMaterial(steamColor, uniforms);
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'manhole-steam';
  // For the native port's trace (tools/ambienttrace/manholesteam.mjs): the clock and the wind.
  mesh.userData.steam = { uniforms, wind };
  mesh.renderOrder = 5;
  // Static quads: the bounding sphere three works out once is the right one.
  scene.add(mesh);

  const kick = vents.map(() => ({ amount: 0, dir: 0 }));
  const kickAttr = geo.attributes.aKick;
  let lastX = null, lastZ = null;

  return {
    mesh,
    vents,
    wind,
    kick,
    /** Advance the billows, and let the taxi through. `dark` is 0 in daylight and 1 at full night. */
    update(dt, taxi, dark = 0) {
      uniforms.uSteamTime.value += dt;
      material.emissive.copy(steamColor).multiplyScalar(GLOW + (GLOW_NIGHT - GLOW) * dark);
      let vx = 0, vz = 0;
      if (taxi && lastX !== null && dt > 0) { vx = (taxi.x - lastX) / dt; vz = (taxi.z - lastZ) / dt; }
      if (taxi) { lastX = taxi.x; lastZ = taxi.z; }
      const speed = Math.hypot(vx, vz);
      let dirty = false;
      vents.forEach((s, n) => {
        const k = kick[n];
        const near = taxi && Math.hypot(taxi.x - s.x, taxi.z - s.z) < KICK_REACH;
        if (near && speed > KICK_SPEED) {
          k.amount = 1;
          // Across the screen in the quad's own downwind sense.
          k.dir = Math.sign((vx * RIGHT.x + vz * RIGHT.z) * wind) || 1;
          dirty = true;
        } else if (k.amount > 0) {
          k.amount = Math.max(0, k.amount - dt / KICK_HEAL);
          dirty = true;
        }
      });
      if (!dirty) return;
      vents.forEach((_, n) => {
        // Eased, so the plume settles back rather than snapping on the last frame.
        const a = kick[n].amount * kick[n].amount * (3 - 2 * kick[n].amount);
        for (let c = 0; c < 6; c++) kickAttr.setXY(n * 6 + c, a, kick[n].dir);
      });
      kickAttr.needsUpdate = true;
    },
  };
}
