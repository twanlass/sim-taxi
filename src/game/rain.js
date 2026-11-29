import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { AO_UNIFORMS, CLOUD_UNIFORMS, CLOUD_GLSL } from '../util/geo.js';
import { WET_EXTENT } from './squall.js';
import { HALF_SPAN_X, HALF_SPAN_Z } from '../city/grid.js';
import { gpuMaterials } from '../util/gpu.js';
import { shaftTwin, splashGeometry, splashTwin, streakTwin, sunRayTwin } from './gpurain.js';
import { createWetNodes } from './gpuwet.js';
import { lensTwin } from './gpulens.js';

/**
 * Rain Mode — `?rain`. An exploration, off by default: the city on a wet afternoon.
 *
 * Five layers, cheapest-looking first:
 *
 * 1. **The grade** (`grade`). Overcast light laid over whatever hour the day clock is at — hooked
 *    into `daylight.apply` before anything reads the keyframe, so the haze and the clouds follow it
 *    for free.
 * 2. **Wet ground** (`wetGround`). The ground mesh's own material, patched: up-facing surfaces go
 *    darker, the road goes darker still, and a noise field lays puddles on the asphalt. Then every
 *    wet fragment mixes in a *reflection* of the city.
 * 3. **The reflection** (`renderReflection`). The whole scene drawn a second time, at half
 *    resolution, through a mirror of the main camera about y = 0. Under an orthographic camera that
 *    is exact: the reflection of a point is where its mirror image lands through the *same*
 *    projection, so the ground reads it back at its own `gl_FragCoord` — no reflector plane, no
 *    oblique clip. Two details make it work:
 *      - a mirror flips handedness, which turns every front face into a back face. A second flip
 *        in screen x (`FLIP_X` on the projection) turns them back, and the ground samples at
 *        `1 - u` to undo it;
 *      - the ground itself sits *on* the mirror plane and would cover everything, so the pass
 *        clips at `CLIP_Y`. The road (y 0) and its paint (0.02) go; the pavement (0.36) stays and
 *        reflects as its own kerb.
 *    It has to cost a second city's worth of draws and nothing more, which takes two things —
 *    see `renderReflection`: the clip is the projection's near plane rather than a clipping
 *    plane, and the target is drawn the way the screen is.
 *    The ground blurs it along screen y — the way lights smear on real wet asphalt — and wobbles
 *    it with ripples; a puddle is the same read with the blur taken out.
 * 4. **Rain and splashes**. Instanced streaks and point-sprite crowns, both animated entirely in
 *    the vertex shader off one clock and a box that wraps around the camera's target, so the CPU
 *    does nothing per drop and a pan never runs out of weather.
 * 5. **The lens** (`renderLens`). Drops on the glass: the finished frame copied to a texture and
 *    drawn back through a handful of small inverted lenses. Not a composer — a copy and one
 *    fullscreen triangle — so the main render keeps its MSAA and its stencil.
 *
 * Plus `GRIP`, which `main.js` hands to the traffic model: everything brakes softer in the wet.
 */

/** Everything below this is left out of the mirror pass — the road and its paint. */
const CLIP_Y = 0.03;
/**
 * How far above `CLIP_Y` the mirror pass keeps anything: its far plane, now that its near plane
 * is the clip. Depth runs along this span, so it only has to clear the tallest thing in the city
 * with room to spare; at 24 bits over 1000 units the depth step is 6e-5.
 */
const MIRROR_DEPTH = 1000;

/** The mirror target, as a fraction of the drawing buffer. The blur hides the rest. */
const REFLECT_SCALE = 0.5;

/** What braking is worth on a wet road, as a fraction of dry. Traffic plans its stops off the
 *  same number it brakes with, so this lengthens every stop rather than making anyone run a red. */
export const GRIP = 0.6;

/** Seconds for the drops on the glass to dry off once the rain stops, by default. */
export const LENS_DRY = 12;


/** The streaks: how many, and the box they wrap in around the camera target. */
const DROPS = 14000;
/**
 * A squall's wrap box is wider than the first front's (108 units) by the drizzle band, so it
 * carries more drops, by the area, to keep the downpour as dense as `DROPS` made it in 108.
 * The extra drops cost vertices only: a drop outside the cell is clipped before it rasterises,
 * which the first front never did, so the fragments drawn are the falling ones.
 */
const SQUALL_BOX_FIRST = 108;
const DROPS_MAX = 20000;
const BOX = new THREE.Vector3(220, 60, 220);
const FALL = new THREE.Vector3(3.5, -34, 2);   // u/s, with a little wind
const STREAK_LEN = 1.9;
const STREAK_W = 0.07;
const STREAK_OPACITY = 0.32;

/** The crowns thrown up where drops land. */
const SPLASHES = 2600;
const SPLASH_BOX = 180;
const SPLASH_Y = 0.38;      // just over the pavement, so it is not buried by the kerb blocks

/** How often each splash slot fires, per second, and what fraction of a cycle it is visible. */
const SPLASH_RATE = 1.4;
const SPLASH_LIFE = 0.16;

/**
 * What the storm looks like at its peak — two moods, picked by the flag (`?storm=night`,
 * `?rain=night`; the shower is the default).
 *
 * - **shower**: a sun shower. The sky goes grey but stays daylight; the sun keeps its strength and
 *   its warmth, and the *clouds* do the dimming — a drifting field (`cover`, see CLOUD_UNIFORMS in
 *   util/geo.js) that leaves most of the city in cloud shade and lets the sun through in patches,
 *   with shafts of light standing in the rain over each gap. The city's lights still come on.
 * - **night**: the first storm this mode had — most of the way to night, the sun all but gone, the
 *   lamps doing the work. Too dark to play in as the default.
 *
 * `sky` scales the sky's colours and `skyMix` is how far they are pulled to the rain palette;
 * `sunMix` how far the sun's colour goes grey; `sun` and `fill` multiply the two lights; `cover` is
 * the cloud cover at the peak; `haze` the haze; `reflectSky` what a puddle shows where nothing
 * stands over it; `shafts` the sun shafts' strength; `glint` how hard wet ground shines where the
 * sun is on it.
 */
export const MOODS = {
  shower: {
    sky: 1.0, skyMix: 0.5, sunMix: 0.15, sun: 1.15, fill: 1.05, cover: 0.46, haze: 0.26,
    reflectSky: PALETTE.rainReflectShower, shafts: 1, glint: 0.9,
  },
  night: {
    sky: 0.6, skyMix: 0.85, sunMix: 0.7, sun: 0.15, fill: 0.72, cover: 1.05, haze: 0.34,
    reflectSky: PALETTE.rainReflectSky, shafts: 0, glint: 0,
  },
};

/** Shafts of sun standing in the rain over the gaps in the cloud. */
const SHAFTS = 40;
const SHAFT_BOX = 170;
const SHAFT_LEN = 85;
const SHAFT_STRENGTH = 0.34;

/**
 * Sun rays in a squall's wake (`?sunrays=classic` for none): the sun coming back through the ragged
 * back of the cloud once it has gone over. The storm's shafts above stand over gaps in a field that
 * covers the sky, and under a squall that field is all but clear (its cover follows the 0.2 grey),
 * so they never lit; these follow the cell instead. `SUN_RAYS` quads, scattered round the *trailing*
 * half of the cell across its shade's soft band, each lit only where the shade is partial (sun
 * getting through) and the wet map says the rain has already been — which is what "after it has
 * passed" means at a point, with no timer: ahead of the cell the drizzle soaks the ground to a
 * quarter at most, behind it the downpour left it near 1 and it dries over 45s. Each one breathes
 * on its own slow cycle so the gaps open and close rather than standing like posts.
 *
 * Additive quads rather than a screen-space radial blur on purpose: the sun is behind this camera,
 * so there is no on-screen light source for a blur to streak away from, and a full-screen pass is
 * the one cost the colour grade (#609) was built to avoid. A ray that is not lit collapses in the
 * vertex shader, so a squall with nothing in its wake costs 144 vertex runs and no fill.
 */
const SUN_RAYS = 24;
// 1 first, and where two or three rays overlapped they washed a block out to near white (Tyler:
// "too strong"). Half that keeps them a glow on the wet street.
const SUN_RAY_STRENGTH = 0.5;
const SUN_RAY_LEN = 60;

const Y_MIRROR = new THREE.Matrix4().makeScale(1, -1, 1);
const FLIP_X = new THREE.Matrix4().makeScale(-1, 1, 1);

/** Replace one chunk, loudly: a patch that silently misses is a feature that silently vanishes. */
function inject(source, chunk, replacement, where) {
  if (!source.includes(chunk)) throw new Error(`rain: no ${chunk} in the ${where} shader`);
  return source.replace(chunk, replacement);
}

const inert = {
  enabled: false,
  grade: null,
  wetGround: (mesh) => mesh,
  wetFoliage: (mesh) => mesh,
  renderReflection: () => {},
  warmMirror: (draw) => draw(),
  renderLens: () => {},
  lensSource: () => null,
  setWeather: () => {},
  setSunDir: () => {},
  setSunRays: () => {},
  attachSquall: () => {},
  update: () => {},
  addTo: () => {},
  hideInMirror: () => {},
};

export function createRain(renderer, { enabled = false, mood: moodName = 'shower', crt = null } = {}) {
  if (!enabled) return inert;
  const mood = MOODS[moodName] ?? MOODS.shower;

  const clock = { t: 0 };
  const drawingBuffer = new THREE.Vector2();

  // --- the mirror -------------------------------------------------------------------------------

  // Half float where the GPU can render to it, because eight bits band badly in the darks.
  // WebGPURenderer has no extensions to ask and renders to half float everywhere. Its materials are
  // node materials (game/gpurain.js, game/gpuwet.js); what differs in each pass is marked `gpu`.
  const gpu = gpuMaterials();
  const halfFloat = gpu || renderer.extensions.has('EXT_color_buffer_half_float')
    || renderer.extensions.has('EXT_color_buffer_float');
  const reflectTarget = new (gpu ? THREE.RenderTarget : THREE.WebGLRenderTarget)(2, 2, {
    type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    stencilBuffer: true,
    depthBuffer: true,
  });
  // Drawn exactly the way the screen is: sRGB-encoded, with the renderer's own tone mapping. For
  // any other render target three compiles every material without the encode — a *different
  // program* — and so every lit material went back through `getProgram` twice a frame, into
  // the mirror and out of it. Measured headless (`tools/perf.mjs`, `?squall=0.5`): 3.9 ms
  // of the frame's 15.5 ms of JS was that lookup, and on an iPhone the squall row of `?bench`
  // read 14.7 ms of CPU against 3.3 dry. `isXRRenderTarget` is the one switch three has that
  // keeps the screen's encode on a target (WebGLRenderer `setProgram`, WebGLPrograms
  // `getParameters`); nothing else reads it for a WebGL2 target that is not multisampled. The
  // ground decodes what it samples (`WET_REFLECT`). In the eight-bit fallback the
  // target is SRGB8_ALPHA8, which the hardware encodes on write and decodes on read, so the
  // sample still comes back holding the shader's encode and the same decode undoes it.
  // The reflection's colours move a little with it, because fog and unlit colours now go in the
  // way the screen takes them: in-page A/B of one frozen frame, 6% of pixels moved by more than
  // 6/255 and none by more than 46.
  //
  // Under WebGPU every node material already writes display values to whatever it is drawn into
  // (game/gpufog.js), so the target needs neither switch, and must not be tagged sRGB: three
  // would decode on the read and the ground's own decode would run on top of it.
  if (!gpu) {
    reflectTarget.texture.colorSpace = THREE.SRGBColorSpace;
    reflectTarget.isXRRenderTarget = true;
  }
  const mirrorCam = new THREE.OrthographicCamera();
  mirrorCam.matrixAutoUpdate = false;
  mirrorCam.matrixWorldAutoUpdate = false;
  const clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -CLIP_Y);
  const viewPlane = new THREE.Plane();
  // Blank AO for the mirror pass: the real AO buffer is a screen-space map of the *main* view,
  // and sampling it at mirrored fragments stamps the city's creases onto its own reflection.
  const noAO = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  noAO.needsUpdate = true;
  // And the ground still draws in the mirror pass (its pavement survives the clip), so it must not
  // be sampling the target it is being drawn into — that is a feedback loop, and the draw fails.
  const whiteTexel = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  whiteTexel.needsUpdate = true;
  const noReflect = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  noReflect.needsUpdate = true;
  // What the mirror shows where nothing stands: the cloud overhead, but dark. The first cut cleared
  // to the horizon grey and drew the sky dome into the mirror too, and every wet street came out a
  // pale wash with its paint gone — an overcast sky is the brightest thing in the scene, and a
  // puddle is a mirror of it.
  const skyTint = new THREE.Color(mood.reflectSky);
  // WebGL converts a clear colour to the target's colour space; WebGPURenderer writes the numbers
  // it is given, and this target holds display values.
  const skyClear = gpu ? skyTint.clone().convertLinearToSRGB() : skyTint;
  const hidden = [];
  // The sun, found on the first mirror pass: under WebGPU the shadow map belongs to the light.
  let sunLights = null;

  const groundUniforms = {
    tRainReflect: { value: reflectTarget.texture },
    // Where the ground is wet, as a map over the island — the squall's trail (game/squall.js). A
    // single white texel otherwise, so every other mode reads "wet everywhere" through the same
    // lookup and `uRainWet` stays the one level.
    tWetMap: { value: whiteTexel },
    uWetExtent: { value: WET_EXTENT },
    uRainScreen: { value: new THREE.Vector2(1, 1) },
    uRainTime: { value: 0 },
    uRainWet: { value: 1 },
    uRainSheen: { value: new THREE.Color(PALETTE.rainSheen) },
    // Wet ground in a patch of sun, in the shower: the asphalt the light has found. Not a specular
    // highlight — the sun is behind this camera, so a true one could never face it — but the warm
    // lift a sunlit wet street reads as.
    uRainGlint: { value: mood.glint },
    uRainGlintColor: { value: new THREE.Color(PALETTE.sunShaft) },
  };

  // The mirror is a second full render of the city, so it is skipped outright while the streets
  // are dry. It once had to run on the first frame regardless, to compile the clipped variant of
  // every lit program before the first cloud came over; it draws with the screen's own programs
  // now (see `reflectTarget`), so there is no variant to compile.
  const viewInv = new THREE.Matrix4();

  // Under WebGPU the frame may be going into two attachments (the AO pass, game/gpuframe.js), and
  // three builds a material's shader once for both cameras, with the outputs of whichever pass
  // met it first: a mirror with one attachment then either lacks a target the shader writes or,
  // worse, hands the main pass a shader with one output for a pipeline with two, which is a
  // validation error and an invalid pass. So the mirror takes the same layout the frame has, and
  // carries a second attachment nobody reads.
  let mirrorPair = null;
  let mirrorPrimed = false;
  function mirrorTarget() {
    const layout = gpu ? renderer.getMRT() : null;
    if (!layout) return reflectTarget;
    if (!mirrorPair) {
      // The frame's attachments by name, `output` first: the one the ground reads.
      const names = Object.keys(layout.outputNodes);
      names.sort((a, b) => (b === 'output') - (a === 'output'));
      // Eight bits, the frame's own format, so the mirror draws with the frame's *pipelines*. A
      // pipeline is keyed on its target's colour format, and a half-float mirror gave every material
      // in the city a second one that nothing else used: 153 of the boot's 344 (headless, seed 7,
      // 2026-11-26), every one a Metal compile on a phone's first launch. Half float was for the
      // darks banding, which was a WebGL worry: there the target held linear values. Under WebGPU
      // every node material writes display values (game/gpufog.js), the same eight bits the screen
      // shows, and the ground blurs what it samples. `?mirrorhalf=classic` is the half-float target.
      const half = new URLSearchParams(window.location.search).get('mirrorhalf') === 'classic';
      mirrorPair = new THREE.RenderTarget(2, 2, {
        count: names.length, type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, stencilBuffer: true, depthBuffer: true,
      });
      names.forEach((name, i) => { mirrorPair.textures[i].name = name; });
    }
    return mirrorPair;
  }

  /**
   * While the boot warms up (`warmMirror`), the mirror is drawn dry, so its pipelines are built
   * behind the load bar rather than on the first wet frame of the run. Every material in the city
   * needs its pipeline for this target too (the frame's own format and attachments, so they are the frame's), and
   * nothing else draws into it: on an iPhone 16 Pro under `?bot` the squall's first wet frame built
   * 95 of them at once, a **3.2 s** freeze, and each thing the mirror then saw for the first time
   * (the bank's dome, the helicopter, a robotaxi) cost another 250–380 ms (2026-11-23).
   *
   * It has to be drawn from inside the frame, where the real one is, and not after it: a first cut
   * drew it once the frame had ended, with the frame's attachments (`setMRT`) already cleared, so
   * three built every material's mirror shader with one output; the first real wet frame then drew
   * those into the frame's two-attachment layout, a WebGPU validation error that switches occlusion
   * off for the rest of the session and rebuilds the whole city for the canvas (an 8 s freeze).
   */
  let warming = false;
  function renderReflection(scene, camera) {
    if (!warming && weather.wet < 0.002) return;
    // Under WebGPU, never on the first frame. The mirror reuses the frame's shadow map without
    // redrawing it, so drawn before the main pass has ever run it binds a shadow map that has not
    // been a render target yet; three then recreates the texture on its first real draw and the
    // bind groups made here go on naming the destroyed one for several frames, each an error.
    if (gpu && !mirrorPrimed) { mirrorPrimed = true; return; }
    renderer.getDrawingBufferSize(drawingBuffer);
    const w = Math.max(2, Math.round(drawingBuffer.x * REFLECT_SCALE));
    const h = Math.max(2, Math.round(drawingBuffer.y * REFLECT_SCALE));
    const reflectTarget = mirrorTarget();
    if (reflectTarget.width !== w || reflectTarget.height !== h) reflectTarget.setSize(w, h);
    groundUniforms.uRainScreen.value.set(1 / drawingBuffer.x, 1 / drawingBuffer.y);

    camera.updateMatrixWorld();
    mirrorCam.matrixWorld.multiplyMatrices(Y_MIRROR, camera.matrixWorld);
    mirrorCam.matrixWorldInverse.copy(mirrorCam.matrixWorld).invert();
    mirrorCam.projectionMatrix.multiplyMatrices(FLIP_X, camera.projectionMatrix);
    // The clip, as the near plane. A clipping plane would do it too, and was how it was first
    // done, but three compiles the clip into every program — so the pass handed every material a
    // second program, and switching to it and back is the `getProgram` churn above all over again.
    // An orthographic projection's depth row can be any plane in view space (Lengyel's oblique
    // near plane, which is simpler without a perspective divide): NDC z = 2·d / MIRROR_DEPTH − 1,
    // with d the height above the clip. Depth then runs along that height instead of along the
    // view axis, which keeps the depth test sound — along any one ray the height is affine in the
    // distance and rises away from a camera that is looking up through the mirror. And the frustum
    // three culls against is built from this same matrix, so whatever sits wholly under the clip is
    // culled before it is drawn rather than drawn and clipped.
    viewPlane.copy(clipPlane).applyMatrix4(mirrorCam.matrixWorldInverse);
    const e = mirrorCam.projectionMatrix.elements;
    // WebGPU's clip volume runs 0..1 in z where GL's runs -1..1: NDC z = d / MIRROR_DEPTH. And the
    // camera has to claim the renderer's convention, or three rebuilds its projection from the
    // (unset) orthographic bounds on the way into the render.
    const k = (gpu ? 1 : 2) / MIRROR_DEPTH;
    mirrorCam.coordinateSystem = camera.coordinateSystem;
    e[2] = k * viewPlane.normal.x;
    e[6] = k * viewPlane.normal.y;
    e[10] = k * viewPlane.normal.z;
    e[14] = k * viewPlane.constant - (gpu ? 0 : 1);
    mirrorCam.projectionMatrixInverse.copy(mirrorCam.projectionMatrix).invert();

    const prevTarget = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    if (gpu) {
      if (!sunLights) {
        sunLights = [];
        scene.traverse((o) => { if (o.isLight && o.castShadow) sunLights.push(o); });
        // three keeps a set of light nodes per scene *and camera*, and a shadow map per set. Left at
        // that the mirror got a sun of its own, with a second shadow map nothing ever drew into,
        // and the two fought over `light.shadow.map`: a destroyed texture in every submit. One set
        // for both cameras, which is also what lets the mirror reuse the frame's shadow map.
        renderer.lighting.set([scene, mirrorCam], renderer.lighting.getNode(scene, camera));
      }
      sunLights.forEach((light) => { light.shadow.autoUpdate = false; });
    }
    const prevAO = AO_UNIFORMS.tAmbientOcclusion.value;
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    const wasVisible = hidden.map((o) => o.visible);

    // The frame's shadow map is reused, not redrawn: the sun has not moved since the last one.
    renderer.shadowMap.autoUpdate = false;
    AO_UNIFORMS.tAmbientOcclusion.value = noAO;
    // The cloud field is placed in world space through the camera that is drawing, and this pass
    // is drawing through the mirror.
    const prevViewInv = viewInv.copy(CLOUD_UNIFORMS.uCloudViewInv.value);
    CLOUD_UNIFORMS.uCloudViewInv.value.copy(mirrorCam.matrixWorld);
    hidden.forEach((o) => { o.visible = false; });
    groundUniforms.tRainReflect.value = noReflect;
    const wet = groundUniforms.uRainWet.value;
    groundUniforms.uRainWet.value = 0;

    renderer.setRenderTarget(reflectTarget);
    renderer.setClearColor(skyClear, 1);
    renderer.clear();
    renderer.render(scene, mirrorCam);

    hidden.forEach((o, i) => { o.visible = wasVisible[i]; });
    groundUniforms.tRainReflect.value = reflectTarget.textures[0];
    groundUniforms.uRainWet.value = wet;
    AO_UNIFORMS.tAmbientOcclusion.value = prevAO;
    CLOUD_UNIFORMS.uCloudViewInv.value.copy(prevViewInv);
    renderer.shadowMap.autoUpdate = prevShadow;
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.setRenderTarget(prevTarget);
    if (gpu) {
      sunLights.forEach((light) => { light.shadow.autoUpdate = true; });
    }
  }

  // --- wet ground -------------------------------------------------------------------------------

  /**
   * Patch the ground mesh's material in place. Chained onto whatever `propMaterial` already
   * installed (AO, the shadow tint, a look mode), and keyed on top of its key so it cannot share
   * a program with the unpatched props.
   *
   * **Not just the ground: the bridges too.** A deck is its own mesh, so for as long as only the
   * ground was patched every span stayed bone dry through a downpour, between two stretches of
   * shining road (reported off a phone in a squall). The drawbridge needs nothing more than the
   * patch — it is flat, so its carriageway is at y = 0 like any street and its footway at `KERB_H`.
   * An arch does: the shader tells road from pavement by **height** (`rainRoad`, asphalt is below
   * 0.08), and a carriageway climbing to `ARCH_RISE` reads as a rooftop by its first metre. So
   * `{ deck }` hands it the profile — `deck(x, z)` is the road surface's height under a world point,
   * baked once per vertex into `rainDeck` — and the road test reads height *above the deck*. The
   * slope test (`rainUp`) still reads the real surface, so the hump's flanks stay as wet as the
   * camera can see they ought to be.
   */
  const wetNodes = gpu ? createWetNodes(groundUniforms, CLOUD_UNIFORMS) : null;
  function wetGround(mesh, { deck = null } = {}) {
    const material = mesh.material;
    if (deck) {
      const pos = mesh.geometry.attributes.position;
      const lift = new Float32Array(pos.count);
      for (let k = 0; k < pos.count; k++) lift[k] = deck(pos.getX(k), pos.getZ(k));
      mesh.geometry.setAttribute('rainDeck', new THREE.BufferAttribute(lift, 1));
    }
    if (gpu) {
      wetNodes(material, { deck: Boolean(deck) });
      return mesh;
    }
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${prevKey}-wet${deck ? '-deck' : ''}`;
    material.onBeforeCompile = (shader, r) => {
      prevCompile.call(material, shader, r);
      Object.assign(shader.uniforms, groundUniforms);

      shader.vertexShader = inject(shader.vertexShader, '#include <common>', `#include <common>
varying vec3 vRainWorld;
varying float vRainLift;
varying float vRainDeck;${deck ? '\nattribute float rainDeck;' : ''}`, 'ground vertex');
      shader.vertexShader = inject(shader.vertexShader, '#include <project_vertex>', `#include <project_vertex>
vRainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vRainDeck = ${deck ? 'rainDeck' : '0.0'};
vRainLift = vRainWorld.y - vRainDeck;`, 'ground vertex');

      shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', `#include <common>
${WET_COMMON}`, 'ground fragment');
      shader.fragmentShader = inject(shader.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
${WET_ALBEDO}`, 'ground fragment');
      shader.fragmentShader = inject(shader.fragmentShader, '#include <opaque_fragment>', `${WET_REFLECT}
#include <opaque_fragment>`, 'ground fragment');
    };
    material.needsUpdate = true;
    return mesh;
  }

  /**
   * The parks' grass tufts, wet. `wetGround` cannot do them: everything it does is keyed off a
   * surface facing up (`rainUp`) and lying low (`rainRoad`), and a tuft is a card standing on end
   * whose `grass` test already halves what little wetting it would get. So under a squall the
   * tufts stayed their dry, pale yellow-green while the lawn and the road went dark round them,
   * and they read as lit from somewhere the cell was not — reported off a phone as "grass looks
   * too light in squall", the same on both renderers.
   *
   * Only the albedo half: a tuft takes no reflection and no glint (a blade is not a mirror), and
   * it is wet the moment rain falls on it rather than once the ground has soaked up (`cellRain`
   * as well as the trail), so the cell's own footprint darkens it as it goes over.
   */
  const foliageNodes = wetNodes?.foliage;
  function wetFoliage(mesh) {
    const material = mesh.material;
    if (gpu) {
      foliageNodes(material);
      return mesh;
    }
    const prevCompile = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${prevKey}-wetleaf`;
    material.onBeforeCompile = (shader, r) => {
      prevCompile.call(material, shader, r);
      Object.assign(shader.uniforms, groundUniforms);
      shader.vertexShader = inject(shader.vertexShader, '#include <common>', `#include <common>
varying vec3 vRainWorld;`, 'foliage vertex');
      shader.vertexShader = inject(shader.vertexShader, '#include <project_vertex>', `#include <project_vertex>
vRainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`, 'foliage vertex');
      shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', `#include <common>
${FOLIAGE_COMMON}`, 'foliage fragment');
      shader.fragmentShader = inject(shader.fragmentShader, '#include <color_fragment>', `#include <color_fragment>
${FOLIAGE_ALBEDO}`, 'foliage fragment');
    };
    material.needsUpdate = true;
    return mesh;
  }

  // --- the streaks ------------------------------------------------------------------------------

  const centre = new THREE.Vector3();
  // Where the rain and splashes wrap around: the middle of the frame, or the squall's cell while
  // one is crossing — its curtain is all the rain there is, so all of it goes there.
  const rainCentre = new THREE.Vector3();
  let squall = null;
  const pixelRatio = { value: renderer.getPixelRatio() };

  const streakGeo = new THREE.InstancedBufferGeometry();
  streakGeo.setAttribute('corner', new THREE.Float32BufferAttribute(
    [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1], 2));
  // `position` is never read, but three sizes the draw off it.
  streakGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
  const seeds = new Float32Array(DROPS_MAX * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  streakGeo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  streakGeo.instanceCount = DROPS;

  const streakUniforms = {
    uTime: { value: 0 },
    uCentre: { value: rainCentre },
    uBox: { value: BOX.clone() },
    uFall: { value: FALL },
    uLen: { value: STREAK_LEN },
    uWidth: { value: STREAK_W },
    uColor: { value: new THREE.Color(PALETTE.rainStreak) },
    uOpacity: { value: STREAK_OPACITY },
    uCell: CLOUD_UNIFORMS.uCell,
    uCellEdge: CLOUD_UNIFORMS.uCellEdge,
    uCellTime: CLOUD_UNIFORMS.uCellTime,
    uCellShape: CLOUD_UNIFORMS.uCellShape,
    uCellLight: CLOUD_UNIFORMS.uCellLight,
  };
  const streaks = new THREE.Mesh(streakGeo, new THREE.ShaderMaterial({
    uniforms: streakUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCentre;
      uniform vec3 uBox;
      uniform vec3 uFall;
      uniform float uLen;
      uniform float uWidth;
      uniform vec4 uCell;
      uniform float uCellEdge;
      uniform float uCellTime;
      uniform vec4 uCellShape;
      uniform vec4 uCellLight;
      attribute vec2 corner;
      attribute vec4 seed;
      varying float vAlong;
      varying float vAlpha;
      ${CLOUD_GLSL}
      void main() {
        float speed = 0.8 + 0.4 * seed.w;
        vec3 p = seed.xyz * uBox + uFall * speed * uTime;
        p.xz = uCentre.xz + mod(p.xz - uCentre.xz + 0.5 * uBox.xz, uBox.xz) - 0.5 * uBox.xz;
        p.y = mod(p.y, uBox.y);
        vec3 tail = p - normalize(uFall) * uLen * speed;
        vec4 head = viewMatrix * vec4(p, 1.0);
        vec4 back = viewMatrix * vec4(tail, 1.0);
        vec3 axis = normalize(back.xyz - head.xyz);
        vec3 side = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
        vec4 v = mix(head, back, corner.y);
        v.xyz += side * corner.x * uWidth;
        gl_Position = projectionMatrix * v;
        vAlong = corner.y;
        vAlpha = 0.45 + 0.55 * seed.w;
        // In a squall, only inside the cell — the curtain of rain is the cell. Its drizzle thins
        // the drops rather than fading them (uCellLight.z), each drop falling once the rain where it
        // is passes its own share; 0.85 so every drop is falling in the downpour.
        if (uCell.w > 0.5) {
          float wet = cellRain(p.xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w);
          float share = 0.85 * fract(seed.w * 91.7 + seed.x * 37.3);
          vAlpha *= mix(wet, smoothstep(share, share + 0.15, wet), uCellLight.z);
          // A drop that is not falling is off the screen, not drawn at nothing: most of the wrap
          // box is outside the cell, and every one of those quads was a full fragment pass.
          if (vAlpha <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlong;
      varying float vAlpha;
      void main() {
        float a = uOpacity * vAlpha * (1.0 - vAlong) * smoothstep(0.0, 0.15, vAlong + 0.05);
        gl_FragColor = vec4(uColor, a);
      }
    `,
  }));
  if (gpu) streaks.material = streakTwin(streaks.material);
  streaks.frustumCulled = false;
  streaks.renderOrder = 2;
  streaks.name = 'rain-streaks';

  // --- the splashes -----------------------------------------------------------------------------

  const splashGeo = new THREE.BufferGeometry();
  const splashSeeds = new Float32Array(SPLASHES * 3);
  for (let i = 0; i < splashSeeds.length; i++) splashSeeds[i] = Math.random();
  splashGeo.setAttribute('position', new THREE.Float32BufferAttribute(splashSeeds, 3));
  const splashUniforms = {
    uTime: { value: 0 },
    uCentre: { value: rainCentre },
    uBox: { value: SPLASH_BOX },
    uY: { value: SPLASH_Y },
    uRate: { value: SPLASH_RATE },
    uLife: { value: SPLASH_LIFE },
    uSize: { value: 9 },
    uPixelRatio: pixelRatio,
    uColor: { value: new THREE.Color(PALETTE.rainSplash) },
    uDensity: { value: 1 },
    uCell: CLOUD_UNIFORMS.uCell,
    uCellEdge: CLOUD_UNIFORMS.uCellEdge,
    uCellTime: CLOUD_UNIFORMS.uCellTime,
    uCellShape: CLOUD_UNIFORMS.uCellShape,
    uCellLight: CLOUD_UNIFORMS.uCellLight,
  };
  const splashPoints = new THREE.Points(splashGeo, new THREE.ShaderMaterial({
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCentre;
      uniform float uBox;
      uniform float uY;
      uniform float uRate;
      uniform float uLife;
      uniform float uSize;
      uniform float uPixelRatio;
      uniform float uDensity;
      uniform vec4 uCell;
      uniform float uCellEdge;
      uniform float uCellTime;
      uniform vec4 uCellShape;
      uniform vec4 uCellLight;
      varying float vAge;
      ${CLOUD_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float cycle = uTime * uRate + position.z * 17.0;
        float n = floor(cycle);
        vAge = fract(cycle) / uLife;
        // A fresh spot every cycle, hashed from the slot and the cycle count.
        vec2 r = vec2(hash(position.xy + n * 0.713), hash(position.yx * 1.31 + n * 0.297));
        vec2 xz = uCentre.xz + (r - 0.5) * uBox;
        gl_Position = projectionMatrix * viewMatrix * vec4(xz.x, uY, xz.y, 1.0);
        // A slot fires only if it is inside this moment's share of the rain.
        if (position.x > uDensity) vAge = 1.0;
        if (uCell.w > 0.5 && position.y > cellRain(xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w)) vAge = 1.0;
        gl_PointSize = vAge < 1.0 ? uSize * uPixelRatio * (0.45 + 0.75 * vAge) : 0.0;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAge;
      void main() {
        if (vAge >= 1.0) discard;
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        p.y *= 1.9;                     // flattened into the ground plane by the 33 degree view
        float d = length(p);
        float ring = smoothstep(0.55, 0.8, d) * smoothstep(1.0, 0.82, d);
        float crown = smoothstep(0.35, 0.0, length(p - vec2(0.0, -0.6 + 0.9 * vAge))) * (1.0 - vAge);
        float a = max(ring * 0.55, crown) * (1.0 - vAge * vAge);
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a * 0.7);
      }
    `,
  }));
  const splashes = gpu ? new THREE.Mesh(splashGeometry(splashSeeds), splashTwin(splashPoints.material)) : splashPoints;
  splashes.frustumCulled = false;
  splashes.renderOrder = 2;
  splashes.name = 'rain-splashes';

  // --- the sun shafts --------------------------------------------------------------------------------

  const shaftGeo = new THREE.InstancedBufferGeometry();
  shaftGeo.setAttribute('corner', new THREE.Float32BufferAttribute(
    [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1], 2));
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
  const shaftSeeds = new Float32Array(SHAFTS * 4);
  for (let i = 0; i < shaftSeeds.length; i++) shaftSeeds[i] = Math.random();
  shaftGeo.setAttribute('seed', new THREE.InstancedBufferAttribute(shaftSeeds, 4));
  shaftGeo.instanceCount = SHAFTS;
  const shaftUniforms = {
    uCentre: { value: centre },
    uBox: { value: SHAFT_BOX },
    uLen: { value: SHAFT_LEN },
    uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.7).normalize() },
    uStrength: { value: SHAFT_STRENGTH * mood.shafts },
    uColor: { value: new THREE.Color(PALETTE.sunShaft) },
    // The field's own uniforms, by reference, so a shaft can only ever stand over a gap.
    uCloudCover: CLOUD_UNIFORMS.uCloudCover,
    uCloudTime: CLOUD_UNIFORMS.uCloudTime,
    uCloudScale: CLOUD_UNIFORMS.uCloudScale,
    uCloudDrift: CLOUD_UNIFORMS.uCloudDrift,
  };
  const shafts = new THREE.Mesh(shaftGeo, new THREE.ShaderMaterial({
    uniforms: shaftUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform vec3 uCentre;
      uniform float uBox;
      uniform float uLen;
      uniform vec3 uSunDir;
      uniform float uStrength;
      uniform float uCloudCover;
      uniform float uCloudTime;
      uniform float uCloudScale;
      uniform vec2 uCloudDrift;
      attribute vec2 corner;
      attribute vec4 seed;
      varying vec2 vCorner;
      varying float vAlpha;
      ${CLOUD_GLSL}
      void main() {
        // Ride the wind at exactly the rate the field does, so a shaft stays over its gap.
        vec2 wind = -uCloudDrift * uCloudScale;
        vec2 xz = seed.xy * uBox + wind * uCloudTime;
        xz = uCentre.xz + mod(xz - uCentre.xz + 0.5 * uBox, vec2(uBox)) - 0.5 * uBox;
        float sun = cloudSun(xz, uCloudTime, uCloudCover, uCloudScale, uCloudDrift);
        // Only where there is a gap, and only while there is cloud around it to make it a shaft.
        vAlpha = sun * smoothstep(0.08, 0.35, uCloudCover) * uStrength * (0.5 + 0.5 * seed.w);
        vec4 foot = viewMatrix * vec4(xz.x, 0.0, xz.y, 1.0);
        vec4 head = viewMatrix * vec4(vec3(xz.x, 0.0, xz.y) + uSunDir * uLen, 1.0);
        vec3 axis = normalize(head.xyz - foot.xyz);
        vec3 side = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
        float width = mix(2.5, 7.0, seed.z) * (1.0 + 0.8 * corner.y);
        vec4 v = mix(foot, head, corner.y);
        v.xyz += side * corner.x * width;
        gl_Position = projectionMatrix * v;
        vCorner = corner;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        float across = 1.0 - abs(vCorner.x);
        across *= across;
        float along = smoothstep(0.0, 0.06, vCorner.y) * pow(1.0 - vCorner.y, 1.4);
        gl_FragColor = vec4(uColor * vAlpha * across * along, 1.0);
      }
    `,
  }));
  if (gpu) shafts.material = shaftTwin(shafts.material);
  shafts.frustumCulled = false;
  shafts.renderOrder = 2;
  shafts.name = 'rain-sunshafts';

  hidden.push(streaks, splashes, shafts);

  // --- the squall's sun rays (SUN_RAYS above) ------------------------------------------------------

  const rayGeo = new THREE.InstancedBufferGeometry();
  rayGeo.setAttribute('corner', shaftGeo.getAttribute('corner'));
  rayGeo.setAttribute('position', shaftGeo.getAttribute('position'));
  const raySeeds = new Float32Array(SUN_RAYS * 4);
  for (let i = 0; i < raySeeds.length; i++) raySeeds[i] = Math.random();
  // Spread round the trailing half evenly rather than at random: two dozen random angles bunch, and
  // a bunch reads as one fat ray.
  for (let i = 0; i < SUN_RAYS; i++) raySeeds[i * 4] = (i + 0.2 + 0.6 * raySeeds[i * 4]) / SUN_RAYS;
  rayGeo.setAttribute('seed', new THREE.InstancedBufferAttribute(raySeeds, 4));
  rayGeo.instanceCount = SUN_RAYS;
  const rayUniforms = {
    uLen: { value: SUN_RAY_LEN },
    uSunDir: shaftUniforms.uSunDir,
    uColor: shaftUniforms.uColor,
    uStrength: { value: 0 },
    uCellDir: { value: new THREE.Vector2(1, 0) },
    tWetMap: { value: whiteTexel },
    uWetExtent: { value: WET_EXTENT },
    uCell: CLOUD_UNIFORMS.uCell,
    uCellEdge: CLOUD_UNIFORMS.uCellEdge,
    uCellTime: CLOUD_UNIFORMS.uCellTime,
    uCellShape: CLOUD_UNIFORMS.uCellShape,
    uCellLight: CLOUD_UNIFORMS.uCellLight,
    uHalfSpan: { value: new THREE.Vector2(HALF_SPAN_X, HALF_SPAN_Z) },
  };
  const sunRays = new THREE.Mesh(rayGeo, new THREE.ShaderMaterial({
    uniforms: rayUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uLen;
      uniform vec3 uSunDir;
      uniform float uStrength;
      uniform vec2 uCellDir;
      uniform sampler2D tWetMap;
      uniform float uWetExtent;
      uniform vec4 uCell;
      uniform float uCellEdge;
      uniform float uCellTime;
      uniform vec4 uCellShape;
      uniform vec4 uCellLight;
      uniform vec2 uHalfSpan;
      attribute vec2 corner;
      attribute vec4 seed;
      varying vec2 vCorner;
      varying float vAlpha;
      ${CLOUD_GLSL}
      void main() {
        // Round the back of the cell, 60 degrees either side of straight behind it — the width of
        // the wet track it leaves — and out across the shade's soft band; each wanders a little
        // along it so the wake is not a fixed comb.
        float a = atan(-uCellDir.y, -uCellDir.x) + (seed.x - 0.5) * 2.1
          + 0.12 * sin(uCellTime * 0.07 + seed.w * 6.283);
        float d = uCell.z + uCellEdge * mix(0.3, 2.6, seed.y);
        vec2 xz = uCell.xy + vec2(cos(a), sin(a)) * d;
        float shade = cellShade(xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w);
        float wet = texture2D(tWetMap, (xz + 0.5 * uWetExtent) / uWetExtent).r;
        // Sun getting through: neither under the full cloud nor out in the open.
        float gap = smoothstep(0.08, 0.3, shade) * (1.0 - smoothstep(0.7, 0.95, shade));
        float passed = smoothstep(0.4, 0.75, wet);
        float breathe = smoothstep(0.1, 0.6, 0.5 + 0.5 * sin(uCellTime * (0.22 + 0.2 * seed.w) + seed.w * 40.0));
        // Not out over the edge fog: a ray standing past the island's last street meets the fog's
        // ground plane in a hard line (Tyler's screenshot, 2026-10-21), so it fades out over the
        // last few units of the city instead.
        vec2 out2 = abs(xz) - uHalfSpan;
        float island = 1.0 - smoothstep(-8.0, 0.0, max(out2.x, out2.y));
        vAlpha = uStrength * gap * passed * breathe * island * (0.6 + 0.4 * seed.z);
        vCorner = corner;
        if (vAlpha < 0.003 || uCell.w < 0.5) {
          // Off: behind the clip volume, so the quad costs no fill.
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 foot = viewMatrix * vec4(xz.x, 0.0, xz.y, 1.0);
        vec4 head = viewMatrix * vec4(vec3(xz.x, 0.0, xz.y) + uSunDir * uLen, 1.0);
        vec3 axis = normalize(head.xyz - foot.xyz);
        vec3 side = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
        float width = mix(3.0, 8.0, seed.z) * (1.0 + 0.8 * corner.y);
        vec4 v = mix(foot, head, corner.y);
        v.xyz += side * corner.x * width;
        gl_Position = projectionMatrix * v;
      }
    `,
    // The storm's shaft profile, with the foot faded in over a third of the length rather than 6%:
    // the quad's base is where it cuts into the ground, and a sharp-footed ray drew that cut as a line.
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        float across = 1.0 - abs(vCorner.x);
        across *= across;
        float along = smoothstep(0.0, 0.35, vCorner.y) * pow(1.0 - vCorner.y, 1.4);
        gl_FragColor = vec4(uColor * vAlpha * across * along, 1.0);
      }
    `,
  }));
  if (gpu) sunRays.material = sunRayTwin(sunRays.material);
  sunRays.frustumCulled = false;
  sunRays.renderOrder = 2;
  sunRays.name = 'rain-sunrays';
  sunRays.visible = false;
  hidden.push(sunRays);

  // --- the lens ---------------------------------------------------------------------------------

  let frameTex = null;
  const lensUniforms = {
    tFrame: { value: null },
    uAspect: { value: 1 },
    uTime: { value: 0 },
    uAmount: { value: 1 },
  };
  const lensScene = new THREE.Scene();
  const lensCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const lensGeo = new THREE.BufferGeometry();
  lensGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const lens = new THREE.Mesh(lensGeo, new THREE.ShaderMaterial({
    uniforms: lensUniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = position.xy * 0.5 + 0.5;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: LENS_FRAGMENT,
  }));
  if (gpu) {
    // A node needs a texture to be built around; the first `renderLens` replaces it.
    lensUniforms.tFrame.value = new THREE.Texture();
    lens.material = lensTwin(lens.material, crt);
  }
  lens.frustumCulled = false;
  lensScene.add(lens);

  /**
   * The WebGPU lens works the other way round: no copy. three's `copyFramebufferToTexture` needs a
   * render in progress to find the canvas (called between renders it threw on a null context),
   * and the frame's last step is already a fullscreen pass (the AO, game/gpuframe.js). So while
   * the glass is wet that pass lands in this target instead of on the canvas, and the lens is one
   * opaque pass that puts it there: the frame as it stands, or bent through a drop.
   * `lensSource()` answers the target, or null while the glass is dry and the frame can go
   * straight to its destination; `main.js` asks before it ends the frame and calls
   * `renderLens({ from })` with the answer once the destination is set.
   */
  let lensFrame = null;
  function lensSource() {
    // Warmed with the mirror: the frame's last quad into this target and the lens onto the screen
    // are two pipelines of their own, built on the first frame the glass got wet (2026-11-23).
    if (!gpu || (!warming && lensLevel < 0.002)) return null;
    renderer.getDrawingBufferSize(drawingBuffer);
    lensFrame ??= new THREE.RenderTarget(2, 2, { depthBuffer: false });
    if (lensFrame.width !== drawingBuffer.x || lensFrame.height !== drawingBuffer.y) {
      lensFrame.setSize(drawingBuffer.x, drawingBuffer.y);
    }
    return lensFrame;
  }

  /** After the main render: copy the frame, draw it back through the drops. */
  function renderLens({ from = null } = {}) {
    if (gpu) {
      if (!from) return;
      lensUniforms.tFrame.value = from.texture;
      lensUniforms.uAspect.value = from.width / from.height;
      const prevAuto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(lensScene, lensCam);
      renderer.autoClear = prevAuto;
      return;
    }
    // A frame copy and a fullscreen pass for nothing, while the glass is dry.
    if (lensLevel < 0.002) return;
    renderer.getDrawingBufferSize(drawingBuffer);
    if (!frameTex || frameTex.image.width !== drawingBuffer.x || frameTex.image.height !== drawingBuffer.y) {
      frameTex?.dispose();
      frameTex = new THREE.FramebufferTexture(drawingBuffer.x, drawingBuffer.y);
      frameTex.minFilter = THREE.LinearFilter;
      frameTex.magFilter = THREE.LinearFilter;
      lensUniforms.tFrame.value = frameTex;
    }
    lensUniforms.uAspect.value = drawingBuffer.x / drawingBuffer.y;
    renderer.copyFramebufferToTexture(frameTex);
    const prevAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(lensScene, lensCam);
    renderer.autoClear = prevAuto;
  }

  // --- the grade --------------------------------------------------------------------------------

  const rainTop = new THREE.Color(PALETTE.rainSkyTop);
  const rainBottom = new THREE.Color(PALETTE.rainSkyBottom);
  const rainSun = new THREE.Color(PALETTE.rainSun);
  const rainHemiSky = new THREE.Color(PALETTE.rainHemiSky);
  const rainHemiGround = new THREE.Color(PALETTE.rainHemiGround);

  /**
   * Overcast, over any hour: the day's own colours pulled most of the way to the rain palette, but
   * scaled by the day's own brightness so a rainy night is still night. Mutates the keyframe
   * `daylight.apply` is about to use.
   */
  function grade(look) {
    const w = weather.dark;
    if (w <= 0) return;
    const bright = Math.min(1, look.fill / 1.2);
    // Storm-dark rather than an honest overcast afternoon, and on purpose: the city's lamps
    // (game/citylights.js) are what a wet street is a mirror for, and they only read against a dim
    // frame. The first cut sat at 0.32 of the sun and 1.15 of the fill and the lights looked like
    // paint; `STORM_SKY` and friends push the peak of `?storm` most of the way to night.
    const sky = (0.25 + 0.75 * bright) * mood.sky;
    look.top.lerp(tmp.copy(rainTop).multiplyScalar(sky), mood.skyMix * w);
    look.bottom.lerp(tmp.copy(rainBottom).multiplyScalar(sky), mood.skyMix * w);
    look.sun.lerp(rainSun, mood.sunMix * w);
    look.hemiSky.lerp(tmp.copy(rainHemiSky).multiplyScalar((0.3 + 0.7 * bright) * mood.sky), 0.75 * w);
    look.hemiGround.lerp(rainHemiGround, 0.6 * w);
    // At night the sun goes behind cloud first and fastest: shadows soften and fade well before the
    // sky has finished darkening. In the shower it keeps its strength — the cloud field does the
    // dimming, a patch at a time.
    look.power *= THREE.MathUtils.lerp(1, mood.sun, Math.min(1, w * 1.4));
    look.fill *= THREE.MathUtils.lerp(1, mood.fill, w);
  }

  /**
   * Where the weather is — `{ dark, rain, wet }`, each 0..1 (game/storm.js). Everything above reads
   * it: the grade through `dark`, the streaks, splashes and lens drops through `rain`, and the
   * ground's gloss and the mirror pass through `wet`. Starts at the full storm, which is `?rain`.
   */
  const weather = { dark: 1, rain: 1, wet: 1 };
  const tmp = new THREE.Color();
  let lensLevel = 1;

  function setWeather({
    dark = weather.dark, rain = weather.rain, wet = weather.wet, lens = rain,
    lensWet = 0, lensDry = LENS_DRY,
  } = {}, dt = 0) {
    weather.dark = dark;
    weather.rain = rain;
    weather.wet = wet;
    groundUniforms.uRainWet.value = wet;
    CLOUD_UNIFORMS.uCloudCover.value = mood.cover * dark;
    streakUniforms.uOpacity.value = STREAK_OPACITY * rain;
    splashUniforms.uDensity.value = rain;
    // Drops land on the glass with the rain and take a while to dry off once it stops. Both ends
    // are time constants in seconds, and 0 means "at once": the storm wets the glass instantly and
    // dries it over `LENS_DRY`, the squall eases both ways (`LENS_WET`/`LENS_DRY_SQUALL` in main.js).
    const tau = lens < lensLevel ? lensDry : lensWet;
    lensLevel = dt > 0 && tau > 0 ? lensLevel + (lens - lensLevel) * Math.min(1, dt / tau) : lens;
    lensUniforms.uAmount.value = lensLevel;
    // The streaks and splashes are *not* hidden at zero, only faded: a mesh's program compiles on
    // the first frame it is drawn, and that frame would be the one the storm arrives on.
  }

  // --- the loop ---------------------------------------------------------------------------------

  const camDir = new THREE.Vector3();

  function update(dt, camera) {
    clock.t += dt;
    groundUniforms.uRainTime.value = clock.t;
    streakUniforms.uTime.value = clock.t;
    splashUniforms.uTime.value = clock.t;
    lensUniforms.uTime.value = clock.t;
    CLOUD_UNIFORMS.uCloudTime.value = clock.t;
    camera.updateMatrixWorld();
    CLOUD_UNIFORMS.uCloudViewInv.value.copy(camera.matrixWorld);
    pixelRatio.value = renderer.getPixelRatio();
    // Wrap the weather around the point on the ground under the middle of the frame.
    camera.getWorldDirection(camDir);
    if (Math.abs(camDir.y) > 1e-4) {
      const t = -camera.position.y / camDir.y;
      centre.copy(camera.position).addScaledVector(camDir, t);
    }
    rainCentre.copy(centre);
    if (squall) {
      const { cell } = squall;
      CLOUD_UNIFORMS.uCell.value.set(cell.x, cell.z, cell.r, cell.on ? 1 : 0);
      CLOUD_UNIFORMS.uCellLight.value.w = cell.strength;
      CLOUD_UNIFORMS.uCellTime.value = squall.state.t;
      if (cell.on) rainCentre.set(cell.x, 0, cell.z);
      rayUniforms.uCellDir.value.set(cell.dirX, cell.dirZ);
    }
  }

  return {
    enabled: true,
    grade,
    setWeather,
    weather,
    wetGround,
    wetFoliage,
    renderReflection,
    /** Draw the mirror on every frame `draw` renders, dry or not (see `renderReflection`). */
    warmMirror: (draw) => {
      warming = true;
      try { draw(); } finally { warming = false; }
    },
    renderLens,
    lensSource,
    update,
    /** Put the falling rain in a scene. */
    addTo: (scene) => { scene.add(streaks, splashes, shafts, sunRays); },
    /** Point the shafts at the sun — `sun.position`, any length. */
    setSunDir: (position) => { shaftUniforms.uSunDir.value.copy(position).normalize(); },
    /** How much sun the squall's rays have to carry, 0..1 — none at night. */
    setSunRays: (level) => { rayUniforms.uStrength.value = SUN_RAY_STRENGTH * level; },
    /** This storm's mood — see MOODS. */
    mood,
    /** The point on the ground under the middle of the frame. */
    centre,
    /**
     * Hand the weather to a squall (game/squall.js): the ground reads its wet map, and the rain
     * and splashes close in around its cell, at the density the whole sky had.
     */
    attachSquall: (s, { sunRays: rays = true } = {}) => {
      squall = s;
      groundUniforms.tWetMap.value = s.texture;
      rayUniforms.tWetMap.value = s.texture;
      // Only a squall has a wake to light, and `?sunrays=classic` has none — so the mesh is
      // visible from boot or never, and its program compiles behind the opening rather than on
      // the frame the first cell goes over.
      sunRays.visible = rays;
      CLOUD_UNIFORMS.uCellEdge.value = s.edge;
      const { ramp } = s;
      CLOUD_UNIFORMS.uCellShape.value.set(ramp.drizzleReach, ramp.drizzle, ramp.shadeIn, ramp.shadeOut);
      CLOUD_UNIFORMS.uCellLight.value.set(ramp.lightLo, ramp.lightSpan, ramp.density, 1);
      // Out to the drizzle's edge (125 units against 108), with the drops grown by the area.
      const span = 2 * (s.cell.r + CLOUD_UNIFORMS.uCellEdge.value * Math.max(1, ramp.drizzleReach)) + 20;
      streakGeo.instanceCount = Math.min(DROPS_MAX, Math.round(DROPS * (span / SQUALL_BOX_FIRST) ** 2));
      streakUniforms.uBox.value.set(span, BOX.y, span);
      splashUniforms.uBox.value = span;
    },
    /** Anything else that must stay out of the mirror — the bloom overlay. */
    hideInMirror: (...objects) => { hidden.push(...objects.filter(Boolean)); },
    uniforms: {
      ground: groundUniforms, streaks: streakUniforms, lens: lensUniforms, shafts: shaftUniforms,
      sunRays: rayUniforms,
      clouds: CLOUD_UNIFORMS,
    },
    reflectTarget,
  };
}

// --- shader bodies -------------------------------------------------------------------------------
// No backticks inside these: they are template literals, and one would end the shader.

const WET_COMMON = /* glsl */ `
uniform sampler2D tRainReflect;
uniform sampler2D tWetMap;
uniform float uWetExtent;
uniform vec2 uRainScreen;
uniform float uRainTime;
uniform float uRainWet;
uniform vec3 uRainSheen;
uniform float uRainGlint;
uniform vec3 uRainGlintColor;
varying vec3 vRainWorld;
// Height above the road surface under this point, and that surface's own height: the same as
// vRainWorld.y and zero everywhere but on an arched bridge deck.
varying float vRainLift;
varying float vRainDeck;

float rainHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float rainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rainHash(i), rainHash(i + vec2(1.0, 0.0)), f.x),
             mix(rainHash(i + vec2(0.0, 1.0)), rainHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Rings spreading from drops landing on a grid of cells, one drop per cell per cycle. Returns the
// slope of the water surface, which is all a reflection needs to wobble.
vec2 rainRipples(vec2 p, float t) {
  vec2 slope = vec2(0.0);
  vec2 cell = floor(p);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(float(x), float(y));
      float h = rainHash(c);
      float cyc = t * (0.8 + 0.6 * h) + h * 13.0;
      float n = floor(cyc);
      float life = fract(cyc);
      vec2 centre = c + vec2(rainHash(c + n * 0.37), rainHash(c.yx + n * 0.71));
      vec2 d = p - centre;
      float r = length(d) + 1e-4;
      float x0 = r - life * 1.2;
      float env = smoothstep(0.3, 0.0, abs(x0)) * (1.0 - life) * (1.0 - life);
      slope += (d / r) * sin(x0 * 22.0) * env;
    }
  }
  return slope;
}
`;

// Inside main(), straight after the vertex colour lands in diffuseColor. Works out how wet this
// fragment is and darkens it: a wet surface is darker because the water film stops light
// scattering back out of it, and a puddle more so.
const WET_ALBEDO = /* glsl */ `
float rainHere = uRainWet * texture2D(tWetMap, (vRainWorld.xz + 0.5 * uWetExtent) / uWetExtent).r;
// Raining on this spot right now, as against merely still wet from it: only the first ripples.
float rainNow = uCell.w > 0.5 ? cellRain(vRainWorld.xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w) : 1.0;
vec3 rainDx = dFdx(vRainWorld);
vec3 rainDy = dFdy(vRainWorld);
float rainUp = smoothstep(0.8, 0.95, abs(normalize(cross(rainDx, rainDy)).y));
float rainRoad = 1.0 - smoothstep(0.08, 0.2, vRainLift);
float rainGrass = step(diffuseColor.r * 1.08, diffuseColor.g) * step(diffuseColor.b, diffuseColor.g);
float rainPuddleN = rainNoise(vRainWorld.xz * 0.16) * 0.7 + rainNoise(vRainWorld.xz * 0.9 + 3.0) * 0.3;
// No puddles up on a hump: water runs off one. It is also where the mirror would lie — the
// reflection is rendered about y = 0, so a puddle 1.9 up would show the city two metres out of
// place, and a puddle is the one wet surface sharp enough for that to read.
float rainPuddle = smoothstep(0.62, 0.68, rainPuddleN) * rainRoad * rainUp * rainHere
  * (1.0 - smoothstep(0.1, 0.4, vRainDeck));
float rainWet = rainHere * mix(0.55, 1.0, rainUp) * mix(0.6, 1.0, rainRoad) * (1.0 - 0.5 * rainGrass);
diffuseColor.rgb *= mix(1.0, 0.58, rainWet);
diffuseColor.rgb *= mix(1.0, 0.7, rainPuddle);
`;

// The grass tufts' share of WET_ALBEDO (see `wetFoliage`). FOLIAGE_DARK is how far a soaked tuft
// goes: darker than the lawn's own wetting (0.87 at full wet, the lawn's `grass` halving it),
// because a tuft starts out lighter than the lawn it stands in — its tips are `grassTip` — and at
// the lawn's figure it stayed the brightest thing under the cell. FOLIAGE_SAT is the wet colour's
// saturation against its own luma: water on a leaf deepens the green as well as dimming it, and a
// plain multiply leaves a dim tuft looking grey once the shade's blue tint is on it.
const FOLIAGE_DARK = '0.62';
const FOLIAGE_SAT = '1.2';
const FOLIAGE_COMMON = /* glsl */ `
uniform sampler2D tWetMap;
uniform float uWetExtent;
uniform float uRainWet;
varying vec3 vRainWorld;
`;
const FOLIAGE_ALBEDO = /* glsl */ `
{
  float leafHere = uRainWet * texture2D(tWetMap, (vRainWorld.xz + 0.5 * uWetExtent) / uWetExtent).r;
  float leafNow = uCell.w > 0.5 ? cellRain(vRainWorld.xz, uCell, uCellEdge, uCellTime, uCellShape, uCellLight.w) : 0.0;
  float leafWet = clamp(max(leafHere, leafNow), 0.0, 1.0);
  float leafLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = max(mix(vec3(leafLuma), diffuseColor.rgb, mix(1.0, ${FOLIAGE_SAT}, leafWet)), 0.0);
  diffuseColor.rgb *= mix(1.0, ${FOLIAGE_DARK}, leafWet);
}
`;

// Before the colour is written: mix in the mirror. Sampled at 1 - u because the mirror pass was
// flipped in x to keep its faces front-facing (game/rain.js). Blurred along screen y — lights on
// wet asphalt smear towards the viewer — except in a puddle, which is a proper mirror.
const WET_REFLECT = /* glsl */ `
{
  vec2 rainUV = gl_FragCoord.xy * uRainScreen;
  vec2 rainRip = rainRipples(vRainWorld.xz / 1.1, uRainTime) * rainNow;
  vec2 rainWob = vec2(rainNoise(vRainWorld.xz * 1.7 + uRainTime * 0.4),
                      rainNoise(vRainWorld.xz * 1.7 - uRainTime * 0.4 + 5.0)) - 0.5;
  vec2 ruv = vec2(1.0 - rainUV.x, rainUV.y);
  ruv += rainRip * mix(0.003, 0.009, rainPuddle) + rainWob * 0.006 * (1.0 - rainPuddle);
  float spread = mix(0.03, 0.004, rainPuddle);
  vec3 refl = vec3(0.0);
  float wsum = 0.0;
  for (int k = -4; k <= 4; k++) {
    float w = 1.0 - abs(float(k)) / 5.0;
    // Decoded per tap rather than after the blur: the blur is meant to average light, and the
    // target holds the screen's sRGB encode (see reflectTarget in game/rain.js).
    refl += sRGBTransferEOTF(texture2D(tRainReflect, ruv + vec2(0.0, float(k) * spread / 4.0))).rgb * w;
    wsum += w;
  }
  refl /= wsum;
  float gloss = rainHere * rainUp * mix(mix(0.07, 0.3, rainRoad), 0.72, rainPuddle) * (1.0 - 0.8 * rainGrass);
  outgoingLight = mix(outgoingLight, refl, gloss);
  outgoingLight += uRainSheen * clamp(length(rainRip), 0.0, 1.0) * mix(0.02, 0.1, rainPuddle) * rainUp * rainRoad;
  // Read off the sun this fragment actually got — cloud field and shadow map both already in it —
  // so a building's shadow stays a shadow. The first cut sampled the cloud field instead and lit
  // the wet street straight through every shadow in the patch.
  float rainSun = dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
  outgoingLight += uRainGlintColor * uRainGlint * rainSun * rainHere * rainUp * mix(0.35, 1.0, rainRoad)
    * mix(0.6, 1.0, rainPuddle) * (1.0 - 0.7 * rainGrass);
}
`;

// Drops on the glass. Small beads that fade in, sit and dry off, a few big ones that do the same,
// and two sizes of drop that run down the screen leaving a wet track behind them. Each is a tiny lens that shows the frame behind it upside down and
// a bit magnified, with a rim and a catch-light. Display space in, display space out — the copied
// frame is already encoded, and a bare ShaderMaterial writes what it is given.
const LENS_FRAGMENT = /* glsl */ `
uniform sampler2D tFrame;
uniform float uAspect;
uniform float uTime;
uniform float uAmount;
varying vec2 vUv;

vec3 lensHash(float p) {
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

// Returns (offset from the drop centre in cell units, normalised radius, coverage).
vec4 beads(vec2 uv, float scale, float density, float t) {
  vec2 p = uv * vec2(uAspect, 1.0) * scale;
  vec2 id = floor(p);
  vec2 f = fract(p) - 0.5;
  vec3 n = lensHash(id.x * 107.45 + id.y * 3543.654);
  if (n.z > density) return vec4(0.0);
  float life = fract(t * (0.04 + 0.05 * n.y) + n.x);
  float a = smoothstep(0.0, 0.03, life) * smoothstep(1.0, 0.55, life);
  vec2 c = (n.xy - 0.5) * 0.5;
  float r = mix(0.1, 0.24, n.z / density) * mix(0.75, 1.0, a);
  vec2 d = f - c;
  d.y *= 1.12;
  float dist = length(d) / r;
  return vec4(d / r, dist, smoothstep(1.0, 0.82, dist) * a);
}

// A drop running down the glass, and the wet track it leaves above itself. Columns are measured in
// screen heights (cols per height), so a drop is round on any aspect. Each live column carries one
// drop that enters above the top edge, runs down with a stick-and-slip wobble along a wiggly path,
// and leaves a tapering streak plus a few stranded beads behind it. Returns the same
// (offset / radius, normalised radius, coverage) as beads().
vec4 sliders(vec2 uv, float t, float cols, float live, float rMin, float rMax, float speed, float seed) {
  vec2 p = vec2(uv.x * uAspect * cols, uv.y);
  float col = floor(p.x);
  vec3 n = lensHash(col * 71.3 + seed);
  if (n.x > live) return vec4(0.0);
  // One lap is 1.6 screen heights: the drop runs from 0.1 above the top to 0.5 below the bottom,
  // so its trail clears the screen before the column comes round again.
  float fall = fract(t * speed * (0.6 + 0.8 * n.y) / 1.6 + n.z);
  float slip = fall + 0.02 * sin(fall * 6.2832 * (3.0 + 5.0 * n.y));   // stick, then slip
  float headY = 1.1 - slip * 1.6;
  float x = col + 0.5 + (n.y - 0.5) * 0.3 + 0.08 * sin(p.y * 9.0 + n.z * 6.2832);
  float dx = (p.x - x) / cols;          // screen heights
  float dy = p.y - headY;               // + is above the head, where the trail is
  float r = mix(rMin, rMax, fract(n.y * 7.31));

  // The head: a little taller than wide, the way a running drop pulls out.
  vec2 hd = vec2(dx, dy * 0.8) / r;
  float hdist = length(hd);
  vec4 head = vec4(hd, hdist, smoothstep(1.0, 0.8, hdist));

  // The track: a thin wet line narrowing to nothing, with beads stranded along it.
  float trail = 0.22 + 0.2 * n.z;
  float u = dy / trail;
  vec4 track = vec4(0.0);
  if (u > 0.0 && u < 1.0) {
    float w = r * 0.42 * (1.0 - u);
    float tdist = abs(dx) / max(w, 1e-4);
    track = vec4(dx / max(w, 1e-4), 0.0, tdist, smoothstep(1.0, 0.5, tdist) * (1.0 - u) * 0.7);
    float k = floor(dy / (r * 2.4));
    vec3 m = lensHash(k * 13.7 + col * 5.1 + seed);
    if (m.x < 0.45) {
      float br = r * mix(0.25, 0.45, m.y) * (1.0 - 0.5 * u);
      vec2 bd = vec2(dx - (m.z - 0.5) * r * 0.3, dy - (k + 0.5) * r * 2.4) / br;
      float bdist = length(bd);
      float bc = smoothstep(1.0, 0.8, bdist) * (1.0 - u * u);
      if (bc > track.w) track = vec4(bd, bdist, bc);
    }
  }
  return head.w >= track.w ? head : track;
}

void main() {
  vec4 a = beads(vUv, 11.0, 0.08, uTime);
  vec4 b = beads(vUv + 0.37, 6.0, 0.02, uTime * 0.7 + 3.0);
  vec4 s = sliders(vUv, uTime, 14.0, 0.5, 0.015, 0.024, 0.5, 4.1);
  vec4 s2 = sliders(vUv, uTime, 26.0, 0.35, 0.008, 0.012, 0.3, 19.7);
  vec4 drop = a;
  if (b.w > drop.w) drop = b;
  if (s.w > drop.w) drop = s;
  if (s2.w > drop.w) drop = s2;
  float cover = drop.w * uAmount;
  if (cover < 0.01) discard;

  // The lens: inverted and magnified about the drop's own centre, bulging most in the middle.
  vec2 bend = drop.xy * sqrt(max(0.0, 1.0 - drop.z * drop.z));
  vec2 src = vUv - bend * 0.022;
  vec3 col = texture2D(tFrame, src).rgb;
  col *= mix(1.0, 0.72, smoothstep(0.55, 1.0, drop.z));                // the rim darkens
  float catchLight = smoothstep(0.35, 0.0, length(drop.xy - vec2(-0.35, 0.4)));
  col += catchLight * 0.16;
  gl_FragColor = vec4(col, cover);
}
`;
