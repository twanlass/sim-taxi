import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { MAX_SPAN, METRO, HALF_SPAN_X, HALF_SPAN_Z } from '../city/grid.js';
import { countInEveryPass } from '../util/geo.js';
import { GRADE_UNIFORMS } from './colorgrade.js';
import { DISTANCE, PLAY_ZOOM, DEPTH_PER_SCREEN_UNIT } from './camera.js';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  modelWorldMatrix, normalize, positionLocal, positionWorld, transformDirection, uniform, vec3,
  mix as mixNode, max as maxNode,
} from 'three/tsl';
import { GPU } from '../util/gpu.js';
import { createFogNode, displayColor, installNodeGrade } from './gpufog.js';
import { installInstanceAttributes } from '../util/gpuinstances.js';
import { bindWaterLights } from '../city/gpuwater.js';

/** The dome's gradient curve. Exported because the haze reads the same gradient — see hazeColor. */
export const SKY_EXPONENT = 0.7;
/** The dome's radius, and how far below the origin its gradient is measured from. Exported because
 * the filler past the edge of the map (city/horizon.js) works out which point of the dome sits
 * behind each of its fragments, and has to be asking about this dome. */
export const SKY_RADIUS = 900;
export const SKY_DROP = 90;

/**
 * The dome on WebGPU. The same gradient off the same uniform objects, so `daylight.js`, the debug
 * panel and the horizon keep writing to `sky.uniforms` and never learn which renderer is running.
 *
 * `displayColor`: the GLSL dome writes its colours to the canvas raw, with no colour-space chunk,
 * so the values the day cycle keys are display values. A node material encodes on the way out,
 * and the decode here is what keeps the dome the colour it has always been. It grades too, as the
 * GLSL dome does.
 */
function skyNodeMaterial(uniforms) {
  const material = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const top = uniform(uniforms.topColor.value);
  const bottom = uniform(uniforms.bottomColor.value);
  const exponent = uniform(SKY_EXPONENT).onRenderUpdate(() => uniforms.exponent.value);
  const h = normalize(positionWorld.add(vec3(0, SKY_DROP, 0))).y;
  material.colorNode = displayColor(mixNode(bottom, top, maxNode(h, 0).pow(exponent)));
  material.uniforms = uniforms;
  material.userData.display = true; // `displayColor` above is the finished pixel
  return material;
}

function createSky() {
  const geometry = new THREE.SphereGeometry(SKY_RADIUS, 24, 12);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(PALETTE.skyTop) },
      bottomColor: { value: new THREE.Color(PALETTE.skyBottom) },
      exponent: { value: SKY_EXPONENT },
      ...GRADE_UNIFORMS,
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPosition;
      void main() {
        vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float exponent;
      varying vec3 vWorldPosition;
      #include <colorgrade_pars_fragment>
      void main() {
        float h = normalize(vWorldPosition + vec3(0.0, ${SKY_DROP.toFixed(1)}, 0.0)).y;
        gl_FragColor = vec4(mix(bottomColor, topColor, pow(max(h, 0.0), exponent)), 1.0);
        #include <colorgrade_fragment>
      }
    `,
  });

  const sky = new THREE.Mesh(geometry, GPU ? skyNodeMaterial(material.uniforms) : material);
  sky.name = 'sky';
  return sky;
}

// --- Atmospheric perspective ----------------------------------------------------------------
//
// A soft haze over the back of the frame, so a block at the top of the screen sits behind some air
// and the one under the taxi doesn't. Without it every façade in the city is drawn at exactly the
// same contrast however far off it is, which is the one cue an orthographic projection cannot give
// you any other way — parallel lines stay parallel and distant blocks stay the same *size*, so
// nothing about the drawing says "further".
//
// **This is three's ordinary distance fog, and the note that used to sit here saying it couldn't be
// was wrong.** The claim was that an orthographic camera 400 units back whitens the whole city
// uniformly. What is actually true is that fog placed from *zero* does: over a scene sitting at
// depth 400 ± 65, `Fog(near = 0, far = 1000)` varies by a few percent across the entire map and
// reads as a flat wash. View-space depth under this camera is `DISTANCE - (p - target)·VIEW_DIR`,
// which spans 335 (near corner) to 465 (far corner) — a perfectly good gradient, once the near/far
// band is placed **around the standoff** rather than starting at the eye.
//
// Two properties of that make this better behaved here than fog usually is:
//
//   - Depth is a function of screen height alone (see DEPTH_PER_SCREEN_UNIT). So the haze is a
//     vertical gradient across the picture, not a pool centred on wherever the camera is aimed.
//   - The camera and its target move together, so the *frame's* depth band is fixed: the bottom
//     edge of the screen is always exactly `DISTANCE - zoom * DEPTH_PER_SCREEN_UNIT`, whatever the
//     player has panned to. Anchoring the near plane there means the near edge of the picture is
//     always perfectly clear, on every viewport and at any pan — the haze can never creep forward
//     onto the taxi.
//
// It is deliberately **linear** (three's `Fog`, a smoothstep between near and far) rather than
// `FogExp2`. Exponential fog is a distance from the *eye*, and this eye is 400 units away from
// everything: any density strong enough to read across the city also puts a several-percent wash on
// the nearest pixel, which is the flat-whitening the old note was afraid of. Linear fog has a hard
// zero, and smoothstep's ease-in spends most of the ramp on the far half of the frame — the near
// half stays untouched and the haze gathers behind it.

/**
 * How much haze the **top of the play frame** carries, as a mix fraction toward the horizon colour.
 *
 * Tuned against the city rather than by eye on a close-up: at play zoom the top of the frame sits at
 * depth 480 and the far corner of the map at 465, so this is very nearly the most haze anything in
 * the city can ever be wearing.
 *
 * It came down from 0.22 when the colour stopped being a near-white (see below). The two trade
 * against each other and that is the whole reason: a wash with no chroma has to be laid on thickly
 * before it says anything, while a fully saturated sky blue says it at less. Past about 0.3 the back
 * of the city reads as *weather* rather than as air, which is a different game.
 */
export const HAZE_TOP = 0.19;

/** Inverse of `smoothstep(0, 1, t)`, which is the curve three's linear fog mixes on. */
const unSmoothstep = (y) => 0.5 - Math.sin(Math.asin(1 - 2 * y) / 3);

/**
 * The fog band for a given frustum half-height: zero haze at the bottom edge of the frame, exactly
 * `top` at the upper edge.
 *
 * `far` lands well past the city (about 847 against a frame that ends at 480) and that is the point
 * — it is the length of ramp needed for smoothstep to have climbed only `HAZE_TOP` by the time it
 * reaches the back of the frame, not a distance anything is drawn at.
 *
 * Exported so `tools/probe.mjs` can re-derive the band from a real frustum instead of trusting the
 * numbers, and so the ⚙️ panel can retune the strength live.
 */
export function hazeRange(top = HAZE_TOP, zoom = PLAY_ZOOM) {
  const half = zoom * DEPTH_PER_SCREEN_UNIT;
  const near = DISTANCE - half;
  // Zero haze wanted: put the far plane past anything the renderer will ever hand it.
  if (top <= 0) return { near, far: near + 1e6 };
  return { near, far: near + (2 * half) / unSmoothstep(Math.min(top, 0.999)) };
}

// --- What colour the haze is ------------------------------------------------------------------
//
// **Not the horizon**, which is what this shipped as first and what made the far city read as
// black-and-white rather than as distance. `skyBottom` is #DCEDF7: a near-white with 27 points of
// spread between its highest and lowest channel, deliberately so (see palette.js — "going paler,
// not white"). Mixed at the 0.22 the haze then carried into `concrete`, the commonest façade in the
// city, it lands on #C0C1BC —
// **5 points of spread**, which is neutral grey. A haze with no chroma of its own can only take
// chroma *away*: it is a value wash, and a value wash is half of atmospheric perspective with the
// recognisable half missing.
//
// So the colour is built in two steps, and both are about getting chroma back:
//
//   - **Sample the dome high.** `HAZE_SKY_H` reads the sky dome's own gradient — the same
//     `pow(h, exponent)` curve the shader runs, hence SKY_EXPONENT being exported — instead of
//     taking its bottom colour flat. There is a physical argument as well as a visual one: the
//     horizon band is the *least* chromatic part of any sky, being where multiple scattering has
//     washed the blue back out, and a column of air seen from 400 units up a 33° diagonal is not
//     that band. At **1.0** the sample is the zenith exactly, `pow(1, exponent)` being 1, so the
//     lerp is a no-op and the haze is simply `skyTop` — see the trade-off below.
//   - **Give the chroma back.** Saturation lifted in the working space with the **hue untouched**,
//     so a change here can only ever restate the sky's own colour more strongly. HSL→RGB cannot
//     leave the cube for any saturation ≤ 1, so this can't clip a channel or bend a hue.
//
// **×2.5 is past the clamp, and deliberately.** `skyTop` at the parked hour measures 0.585
// saturation where getHSL measures, so anything from ×1.71 up pins to fully saturated and 1.8, 2.0
// and 2.5 all give the same #4AC6FF. The effective rule is therefore "take the sky's top colour to
// full saturation", and the number is a ceiling rather than a multiplier. Worth knowing before
// nudging it: to see this move at all you have to come *down* past 1.7, not up.
//
// **The trade-off, stated plainly: the higher up the dome this samples, the less the haze tracks a
// sunset.** At 1.0 it does not track one at all: the dome runs orange at the bottom and deep blue
// at the top at 18:36, so sampling the zenith gives #004788 — the far city goes blue while the
// horizon behind it is still orange, a real inversion of what air does at dusk. That was accepted
// for a while because **the shipped look is 16:24 with the cycle off** (game/daylight.js), where a
// high sample is the whole point: it is what takes the haze from a grey wash to a blue with real
// chroma in it.
//
// 0.73 is where that sits now — most of the way up, so the parked hour still gets its blue
// (#77CFFF, against #4AC6FF at the zenith: paler and a little greener, 136 points of blue-over-red
// rather than 181), while a dusk sample comes off the part of the dome that is at least on its way
// toward the horizon. Anyone who wants dusk back outright still has one slider to move — Sky sample
// down to ~0.35 restores a warm #C17059 there, at the cost of the parked hour.
//
// The road measurement below wants re-taking: asphalt #636972 → #5F7F97 was read at the old 0.17
// and the old zenith #4AC6FF, which is 56 points of blue-over-red against the bare road's 15. The
// claim it was making — that the back of the city is a different *colour* from the front, not just
// a lighter one — survives the move to a stronger but paler haze; the hex does not.
export const HAZE_SKY_H = 0.73;
export const HAZE_SATURATION = 2.5;

/**
 * The two colour knobs as live state rather than constants, because both of them are judgements
 * about a whole frame and neither can be made from the numbers. Seeded from the constants above,
 * moved only by the ⚙️ panel. `hazeColor()` reads this on every call — which is once per keyframe
 * change — so a tweak takes effect on the next frame and survives a running day cycle instead of
 * being overwritten by it.
 */
export const hazeTuning = { skyH: HAZE_SKY_H, saturation: HAZE_SATURATION, top: HAZE_TOP };
// `top` is the strength the ⚙️ panel last asked for, kept here because the weather overwrites the
// fog's own every frame; it is what the Save button (game/tunesave.js) reads.

const hazeHSL = { h: 0, s: 0, l: 0 };

/**
 * The haze colour for a sky: the dome's own gradient sampled at `hazeTuning.skyH`, with its
 * saturation lifted. Writes into `out` and returns it.
 *
 * Called by `game/daylight.js` on every keyframe change, so the haze can never drift away from the
 * sky the way a tint tuned once at golden hour would.
 */
export function hazeColor(top, bottom, out = new THREE.Color()) {
  out.copy(bottom).lerp(top, Math.pow(hazeTuning.skyH, SKY_EXPONENT));
  out.getHSL(hazeHSL);
  return out.setHSL(hazeHSL.h, Math.min(1, hazeHSL.s * hazeTuning.saturation), hazeHSL.l);
}

/** Retune the haze's strength in place — the ⚙️ panel, and the weather each frame. */
let hazeTopNow = HAZE_TOP;
let hazeOff = false;
export function setHazeTop(fog, top) {
  hazeTopNow = top;
  if (hazeOff) {
    // Pushed past everything rather than switched off: `scene.fog` is in every program's key.
    fog.near = 1e6;
    fog.far = 1e6 + 1;
    return;
  }
  const { near, far } = hazeRange(top);
  fog.near = near;
  fog.far = far;
}
/** No haze at all, for the road paint's No lighting view (game/roadpaint.js). */
export function setHazeOff(fog, off) {
  hazeOff = Boolean(off);
  setHazeTop(fog, hazeTopNow);
}

// Captured from the in-game tweak panel. Expressed as elevation/azimuth rather than a raw
// position vector so these numbers mean the same thing here as they do on the sliders.
export const SUN = {
  elevation: THREE.MathUtils.degToRad(28.5),   // ~16:24
  azimuth: THREE.MathUtils.degToRad(56),
  radius: MAX_SPAN * 1.2,
  intensity: 3.55,
  fill: 1.2,
};

/**
 * @param shadowMapSize  the sun's shadow map, in texels a side. 0 switches shadows off entirely
 *                       — `?shadows=off`, see `util/shot.js`. It is a *parameter* rather than a
 *                       constant because it is the second-largest allocation this renderer makes
 *                       after the drawing buffer, and on a device that comes up black the only
 *                       way to find out whether that matters is to ask for less of it.
 */
export function createScene({ shadowMapSize = 2048 } = {}) {
  const scene = new THREE.Scene();

  // The haze over the back of the frame — see the long notes above for why this is a plain linear
  // fog, where its two planes come from, and what its colour is made of. `daylight.js` recomputes
  // that colour through `hazeColor()` on every keyframe change; `PALETTE.fog` is the parked 16:24
  // answer, and what a scene built without a daylight module (the headless tools) keeps.
  const { near, far } = hazeRange();
  scene.fog = new THREE.Fog(PALETTE.fog, near, far);
  // WebGPU: the haze and the fog of war as one node (game/gpufog.js). `scene.fog` stays, as the
  // object the day cycle and the haze tuning write to; the node reads it.
  if (GPU) {
    scene.fogNode = createFogNode(scene.fog);
    installNodeGrade();
    installInstanceAttributes();
  }

  // Held onto so the debug panel can retint the gradient live; its ShaderMaterial uniforms are
  // the only handle on the sky colours.
  const sky = createSky();
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, SUN.fill);
  // On every layer, so the AO and bloom prepasses count it too — see countInEveryPass.
  scene.add(countInEveryPass(hemi));

  // Angled across the grid rather than along it — a sun parallel to the streets throws shadows
  // that line up with the roads and the whole city flattens out.
  // Late afternoon, roughly 5pm. The sun sits at about 13 degrees rather than the 47 it had at
  // noon, which is what actually makes golden hour read: long raking shadows across the grid and
  // one lit face per building. The hemisphere fill drops so those shadows stay deep and warm
  // instead of being washed flat.
  const sun = new THREE.DirectionalLight(PALETTE.sun, SUN.intensity);
  sun.position.set(
    Math.cos(SUN.azimuth) * Math.cos(SUN.elevation) * SUN.radius,
    Math.sin(SUN.elevation) * SUN.radius,
    Math.sin(SUN.azimuth) * Math.cos(SUN.elevation) * SUN.radius,
  );
  sun.castShadow = shadowMapSize > 0;

  // The shadow frustum has to cover the entire city; there's no player to centre it on.
  // A low sun throws shadows far longer than the city is wide, so the shadow frustum has to
  // cover well past the buildings casting them.
  // **The metro fits it to the city instead** (`?city=metro`). `MAX_SPAN * 1.05` each way is a
  // square 2.1 maps across, and the map is all there is to shade: every caster and every receiver
  // is on the slab, so a frustum that holds the slab's bounding sphere holds them whichever way the
  // sun stands (the frustum turns with the light; a sphere does not care). At 10 x 11 blocks that
  // is 173 units of radius plus 12 for the fade skirt and the tallest roof, 185 against 276: a
  // texel is 0.090 world units on a 4096 map where the square gave 0.135 (the island's is 0.062),
  // which is a third of the sharpness the bigger map cost, back for nothing. The island keeps the
  // square it was tuned on (`SHELL_SINK` below is worked out from its texel).
  const extent = METRO ? Math.hypot(HALF_SPAN_X, HALF_SPAN_Z) + 12 : MAX_SPAN * 1.05;
  // Still set when shadows are off: `castShadow` is what decides whether the map is allocated at
  // all, and leaving the size configured means the debug panel can turn them back on live.
  sun.shadow.mapSize.set(Math.max(256, shadowMapSize), Math.max(256, shadowMapSize));
  sun.shadow.camera.left = -extent;
  sun.shadow.camera.right = extent;
  sun.shadow.camera.top = extent;
  sun.shadow.camera.bottom = -extent;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = MAX_SPAN * 3;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.045;
  // Both are the *city's* numbers: buildings are solid boxes, so the shadow map records a far
  // wall a long way behind the face being lit and there is nothing to fight. A bridge is the one
  // caster in this game that is a thin shell, and it needs `sinkShadowCaster` below rather than
  // more of these — see the arithmetic there for why raising either one is the wrong trade.
  //
  // **Every unit of bias is light leaking under a wall.** The bias slides a receiver toward the sun
  // before it is compared, so the ground right at a wall's foot reads as lit for as far as the bias
  // reaches, and PCF smears that edge across its kernel: at -0.0006 (0.215 units down the ray)
  // every building stood in a strip of sunlight on the pavement it should have been shading —
  // reported on the depot, whose pale forecourt shows it best. It was that high because flat roofs
  // were thin shells too: the deck floor 0.04-0.12 deep over its own buried underside, and the
  // helipad 0.1 over the deck, both acned at anything under 0.0004. Those undersides are gone now
  // (`dropBottom`, `PAD_ROOT` in city/buildings.js), which is what bought the drop. Swept at
  // -0.0003 / -0.0002 / 0 against normalBias 0 / 0.03 / 0.045 / 0.06 / 0.12: -0.0002 closes the
  // leak; normalBias under 0.045 brings the roof acne back, and over 0.06 widens the leak again.
  scene.add(countInEveryPass(sun));
  scene.add(sun.target);
  sunLight = sun;

  // The water lights what it reflects by hand, from these two (city/gpuwater.js).
  if (GPU) bindWaterLights(sun, hemi);
  return { scene, sun, hemi, sky: sky.material, fog: scene.fog };
}

// --- Thin casters -----------------------------------------------------------
//
// **How far a shell's shadow geometry is pushed back along the sun's rays, in world units.**
//
// The number comes off the shadow map, not off taste. The sun's frustum is `MAX_SPAN * 1.05` each
// way, so a 2048 map is 252 / 2048 = 0.123 units per texel — and the depth one texel records
// slides by `texel * tan(incidence)` across its own width. A bridge soffit sits up to 70 degrees
// off the light, so that is 0.33 units of slide per texel, and PCFSoft reads a kernel about three
// texels across: call it 1.0. Against that, a deck sits `DECK_THICK` (0.35) above its own soffit,
// which is `0.35 * cos(incidence)` = 0.12 to 0.20 units of separation in light-space depth. The
// map cannot tell the deck from its own underside, so **the deck shadows itself** — a band of blue
// acne smeared down the carriageway, which is exactly what z-fighting looks like and is what it
// got reported as.
//
// The sweep agrees with the arithmetic, which is why the arithmetic is written down: the existing
// constant `shadow.bias` was then worth `0.0006 * 359` = 0.215 units (0.072 since it dropped to
// -0.0002, and the deck still reads clean at 1.0 — shots 14/15), 0.5 on top of it left a
// smudge at the abutment, 0.8 left a trace, and 1.0 is clean. An arch **cannot** shadow itself
// under this sun in the first place — the peak grade is 16 degrees against a sun at 28.6 — so
// there is no real shadow here to protect and the margin is free.
export const SHADOW_SINK = 1.0;

/** The chunk `sinkShadowCaster` patches. Named once so the guard and the replace cannot drift. */
const PROJECT_VERTEX = '#include <project_vertex>';

/**
 * Push one mesh's shadow-map geometry back **along the sun's own rays**, so it stops shadowing
 * itself.
 *
 * The direction is the whole point. A directional light's rays are parallel, so sliding a caster
 * along them moves nothing: the silhouette it stamps on every receiver is pixel-identical, and
 * only the *depth* it is recorded at changes. That is what separates this from turning `bias` or
 * `normalBias` up, which are per-light and would pay for one bridge with peter-panning on every
 * car in the city — measured, the bias that clears the deck (-0.0026) detaches a car's shadow from
 * its wheels by 0.82 units, about 6px at play zoom.
 *
 * And the direction is free: the sun's shadow camera is orthographic and looks *down its own -Z*,
 * so in view space the rays are the Z axis. `mvPosition.z - SHADOW_SINK` is the offset, with no
 * uniform to keep in step with the day cycle.
 *
 * What it costs is the near end of the mesh's *own* shadow: a receiver within `sink` of the caster
 * along the ray stops seeing it. On a bridge that is one thing — the railing's shadow at the foot
 * of its own posts. A rail top is `(KERB_H + RAIL_H) / sin(28.6 deg)` = 2.03 units down the ray
 * from the deck, so at 1.0 the near 0.87 units of that shadow (measured across the deck) goes and
 * the rest still lands. At play zoom the whole shadow is 14px, so what is lost is about seven of
 * them off a line one pixel wide. Nothing a car casts is affected: the car is not sunk.
 *
 * Anything *else* wanting this has to check that trade first — it is only free here because a
 * bridge's shadow lands on water two units down, with no contact edge in shot to peter-pan.
 *
 * **Not `mesh.userData.aoDepthMaterial`** (`setOccluderDepthMaterial`, game/ssao.js). The AO
 * prepass is a screen-space pass with no light direction in it at all; sinking a mesh there would
 * push its occlusion toward the *camera* and hollow out its own contact creases.
 */
// The direction the sun's light travels, in world space, for the WebGPU sink below.
let sunLight = null;
const ray = new THREE.Vector3(0, -1, 0);
const rayFrom = new THREE.Vector3();
const sunRay = uniform(ray).onRenderUpdate(() => (sunLight
  ? ray.setFromMatrixPosition(sunLight.target.matrixWorld).sub(rayFrom.setFromMatrixPosition(sunLight.matrixWorld)).normalize()
  : ray));

export function sinkShadowCaster(mesh, sink = SHADOW_SINK) {
  // WebGPU: no depth material to patch. A node material may say where its vertices stand in the
  // shadow pass alone (`castShadowPositionNode`), in the mesh's own space, so the push is along
  // the sun's ray turned into that space; `transformDirection(v, m)` is `v * m`, the transpose,
  // which for a rotation is world to local (the drawbridge's leaf turns).
  // The material has to be the mesh's own, since the node is the material's and not the mesh's.
  //
  // **A material with a `positionNode` of its own takes the push inside it instead**, scaled by a
  // uniform that is the sink in the shadow pass and zero in every other. three (r180,
  // `Renderer.renderObject`) swaps the shadow material's position node for the caster's, then
  // swaps it again for the cast-shadow one, and puts back what the *second* swap found: the
  // caster's own node, left on the shared shadow material for every caster drawn after it. The
  // deck's intro reached 44 other meshes that way, each warning that it has no `aLIntro`.
  if (mesh.material?.isNodeMaterial) {
    const push = transformDirection(sunRay, modelWorldMatrix);
    if (mesh.material.positionNode) {
      const inShadowPass = uniform(0).onObjectUpdate(({ material }) => (material.isShadowPassMaterial ? sink : 0));
      mesh.material.positionNode = mesh.material.positionNode.add(push.mul(inShadowPass));
    } else {
      mesh.material.castShadowPositionNode = positionLocal.add(push.mul(sink));
    }
    return mesh;
  }
  // The patch below is a string replace into three's own shader, so it asserts its match rather
  // than trusting it: a chunk renamed upstream would leave the replace a silent no-op and the acne
  // back, with nothing logged and nothing to point at. Asserted *here*, where the city is built,
  // rather than inside `onBeforeCompile`, which does not run until the first frame this mesh
  // casts — `tools/check.mjs` reaches this line, and cannot reach that one.
  if (!THREE.ShaderLib.depth.vertexShader.includes(PROJECT_VERTEX)) {
    throw new Error(`sinkShadowCaster: no ${PROJECT_VERTEX} in three's depth vertex shader`);
  }
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  // Three builds the program cache key from a material's parameters, before `onBeforeCompile` has
  // touched the source — so without this the patched depth material collides with the shared
  // unpatched one every other caster in the city draws through, and `acquireProgram` hands back
  // whichever compiled first. The same trap `patchProp` carries in util/geo.js.
  depth.customProgramCacheKey = () => `shadow-sink-${sink}`;
  depth.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(PROJECT_VERTEX, /* glsl */ `
${PROJECT_VERTEX}
mvPosition.z -= ${sink.toFixed(4)};
gl_Position = projectionMatrix * mvPosition;
`);
  };
  mesh.customDepthMaterial = depth;
  return mesh;
}
