/**
 * Ambient occlusion for the WebGPU renderer, and the place its later passes will go.
 *
 * **Not the WebGL arrangement, on purpose.** There (game/ssao.js) every occluder is drawn twice:
 * once into a depth prepass, then the estimator runs at half resolution, then each lit material
 * fetches the result and multiplies its indirect light by it. The prepass is the expensive part on
 * a phone, where the frame's cost tracks its draw calls, and the port exists to cut those. So here
 * the city is drawn once, into a target with a depth texture and a second colour attachment, and
 * one full-screen triangle does the rest:
 *
 *   - attachment 0 is the frame, finished, in display space (see `installNodeGrade`, gpufog.js);
 *   - attachment 1 is, per pixel, the share of the surface's light that is fill rather than sun
 *     (`aoShare`, written by the prop lighting model). Occlusion is a statement about how much
 *     sky reaches a surface, so it takes that share of the pixel down and leaves the sun's alone:
 *     `lit = albedo * (sun + fill * ao) = frame * (1 - share * (1 - ao))`, which is what the GLSL
 *     computes, moved after the sum;
 *   - the depth texture is the main render's own, so the estimator (the same depth Laplacian, same
 *     rings, same thresholds as ssao.js) sees exactly what was drawn, the entrance wave included,
 *     with no second set of depth materials to keep in step.
 *
 * What differs from WebGL, knowingly: the estimator runs at full resolution on a depth buffer that
 * holds everything that writes depth rather than the enrolled occluders alone; the multiply lands
 * after the haze and the grade rather than before (through the display curve, so a crease is the
 * same depth of shade). Landing after the fog means the fog has to scale `aoShare` by what it
 * leaves of the surface (`createFogNode`), or a buried railing keeps its creases.
 *
 * Off with `?ao=off`, and under MSAA for now (a multisampled depth texture cannot be sampled as it
 * stands): the frame then goes straight to the canvas as it did before this file.
 */
import * as THREE from 'three';
import { NodeMaterial, QuadMesh } from 'three/webgpu';
import {
  Fn, If, abs, clamp, diffuseColor, float, max, mix, mrt, output, pow, sRGBTransferEOTF, sRGBTransferOETF, smoothstep,
  step, texture, uniform, uv, vec2, vec3, vec4, select,
} from 'three/tsl';
import { aoShare, hazeShare, rimShare, rimSunLuma } from '../util/gpumaterial.js';
import { GLOSS_UNIFORMS, RIM_MAX_WORLD } from '../util/geo.js';
import { createGlowChain, glowLight, glowState, GLOW_RANGE } from './gpubloom.js';
import { RING_BROAD, RING_TIGHT, FALLOFF, MAX_DEPTH_DIFF } from './ssao.js';
import { rcas } from './gpusharpen.js';
import { createInk } from './gpuink.js';
import { INK, inkClass } from './inkclass.js';

// The estimator's radii are clamped in texels of the WebGL pass's half-resolution buffer; kept in
// those units so a crease is as wide here as there.
const MIN_RADIUS_TEXELS = 1.0;
const MAX_RADIUS_TEXELS = 6.0;

// 0.6 is the WebGL pass's strength. Measured on the overview (`?shot=1&msaa=off`, mean darkening
// by luminance band) the same number here took 2.9/255 off the mid-tones against WebGL's 2.2: the
// depth buffer holds more than the enrolled occluders, and the estimator is not softened by a
// half-resolution upsample. Three quarters of it lands on WebGL's figure.
export const STRENGTH = 0.45;

// The estimator at half resolution (`?aohalf=classic` runs it per pixel of the frame, as it did).
const AO_HALF = new URLSearchParams(globalThis.location?.search ?? '').get('aohalf') !== 'classic';
// Measurement only: `?aoest=off` keeps the frame target and its pass and skips the estimator, so
// a GPU timing can split what the occlusion costs from what the target it rides on costs.
const AO_ESTIMATE = new URLSearchParams(globalThis.location?.search ?? '').get('aoest') !== 'off';

export function createGpuFrame(renderer, { strength = STRENGTH, crt = null, sharpen = 0, ink = false } = {}) {
  const depthTexture = new THREE.DepthTexture(1, 1);
  depthTexture.format = THREE.DepthStencilFormat;
  depthTexture.type = THREE.UnsignedInt248Type;
  // A third attachment while the bloom is on: the light each fragment sends it (game/gpubloom.js),
  // blended by the frame's own alpha so a flame's glow fades with the flame.
  const glow = glowState.enabled;
  const target = new THREE.RenderTarget(1, 1, { count: glow ? 3 : 2, depthTexture, stencilBuffer: true });
  target.textures[0].name = 'output';
  target.textures[1].name = 'share';
  if (glow) target.textures[2].name = 'glow';
  const layout = mrt({
    output,
    share: vec4(aoShare, rimShare,
      // Land more than half gone into the sky still has its depth, and its outline was left hanging in the air.
      ink ? select(hazeShare.greaterThan(0.5), INK.haze, inkClass) : 0, diffuseColor.a),
    ...(glow ? { glow: vec4(glowLight.div(GLOW_RANGE), output.a) } : {}),
  });
  const glowChain = glow ? createGlowChain(renderer, target.textures[2]) : null;

  const tight = uniform(new THREE.Vector2());
  const broad = uniform(new THREE.Vector2());
  const depthScale = uniform(1);
  const amount = uniform(strength);
  // One texel of the frame, and the render scale's sharpen strength (0 builds none).
  const texel = uniform(new THREE.Vector2());
  const sharpenAmount = uniform(sharpen);
  // The rim line (RIM_LIGHT, RIM_SKY and gRimEdge in util/geo.js): its steps across the screen
  // toward the sun and up, the sun's colour, and the panel's live numbers.
  const rimSunStep = uniform(new THREE.Vector2());
  const rimUpStep = uniform(new THREE.Vector2());
  const rimSun = uniform(new THREE.Color(0, 0, 0));
  const rimTint = uniform(GLOSS_UNIFORMS.uRim.value);        // rgb the tint, w the strength
  const rimShape = uniform(GLOSS_UNIFORMS.uRimShape.value);  // gap, sky, width, the paint's own hue
  const rimSky = uniform(GLOSS_UNIFORMS.uGlossTop.value);
  let sunLight = null;
  // The CRT screen (game/gpucrt.js) wraps this pass; 0 for a frame the wet lens will finish.
  const screenOn = uniform(1);

  const frame = texture(target.textures[0]);
  const share = texture(target.textures[1]);
  const depth = texture(depthTexture);

  // The occlusion at `at`, from the frame's own depth: the depth Laplacian, clamped to its concave
  // half (ssao.js), over a tight cross and a broad diagonal.
  const viewDepthAt = (at, offset) => depth.sample(at.add(offset)).r.mul(depthScale);
  const occlusionAt = (at) => {
    const z0 = viewDepthAt(at, vec2(0, 0)).toVar();
    const pair = (offset, radius) => {
      const a = z0.sub(viewDepthAt(at, offset)).toVar();
      const b = z0.sub(viewDepthAt(at, offset.negate())).toVar();
      const valid = step(abs(a), radius * MAX_DEPTH_DIFF).mul(step(abs(b), radius * MAX_DEPTH_DIFF));
      return valid.mul(clamp(a.add(b).mul(0.5 / (radius * FALLOFF)), 0.0, 1.0));
    };
    const either = (a, b) => a.add(b).sub(a.mul(b));
    const d = broad.mul(0.70710678);
    return either(
      either(pair(vec2(tight.x, 0), RING_TIGHT), pair(vec2(0, tight.y), RING_TIGHT)),
      either(pair(vec2(d.x, d.y), RING_BROAD), pair(vec2(d.x, d.y.negate()), RING_BROAD)),
    );
  };

  // **Half resolution.** The estimator is nine depth fetches a pixel, and it ran on every pixel of
  // a 2x frame; here it runs on a quarter of them, into one 8-bit channel the composite reads back
  // through the hardware's bilinear filter. That is the WebGL pass's own arrangement (ssao.js:
  // "linear filtering here *is* the blur") and its own trade: the taps are fixed, not jittered, so
  // there is no noise for a bilateral blur to hide, and what the upsample can get wrong is half a
  // texel of crease leaking across a silhouette — 0.07 world units at play zoom, a pixel at 2x.
  // The radii are in texture coordinates, clamped in texels of a half-res buffer already, so a
  // crease is the same width either way.
  const aoTarget = AO_HALF && AO_ESTIMATE ? new THREE.RenderTarget(1, 1, {
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
  }) : null;
  let aoQuad = null;
  if (aoTarget) {
    aoTarget.texture.name = 'occlusion';
    const aoMaterial = new NodeMaterial();
    aoMaterial.depthTest = false;
    aoMaterial.depthWrite = false;
    aoMaterial.fog = false;
    aoMaterial.userData.display = true;
    aoMaterial.fragmentNode = Fn(() => vec4(occlusionAt(uv()), 0, 0, 1))();
    aoQuad = new QuadMesh(aoMaterial);
  }
  const occlusionTex = aoTarget ? texture(aoTarget.texture) : null;

  /**
   * **Depth of field**, for the garage alone (game/garageroom.js): what stands well behind or in front of
   * the taxi is swapped for a blurred copy of the frame, made at half resolution before the last pass.
   * It is a second last pass and not a branch in the first, so the city pays nothing for it; the room's
   * own warm-up draw compiles it (`focusQuad`). A pixel only takes from neighbours that are themselves out
   * of focus, so the taxi leaves no yellow on the wall behind it.
   */
  let focused = false;
  let focusQuad = null;
  let softQuad = null;
  let softTarget = null;
  const focusAt = uniform(0);
  const focusRange = uniform(new THREE.Vector2(1, 2));
  const focusSize = uniform(new THREE.Vector2());
  let focusRadius = 0;
  const outOfFocus = (at) => smoothstep(focusRange.x, focusRange.y, abs(viewDepthAt(at, vec2(0, 0)).sub(focusAt)));
  const TAPS = 32;
  function buildFocus() {
    softTarget = new THREE.RenderTarget(1, 1, {
      type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false,
    });
    const soften = new NodeMaterial();
    soften.depthTest = false;
    soften.depthWrite = false;
    soften.fog = false;
    soften.userData.display = true;
    soften.fragmentNode = Fn(() => {
      const at = uv();
      const own = outOfFocus(at).toVar();
      const spread = max(own, 0.35).toVar();
      const sum = vec4(frame.sample(at).rgb, 1).mul(own.add(0.002)).toVar();
      for (let i = 1; i < TAPS; i++) {
        const a = i * 2.39996;
        const r = Math.sqrt(i / TAPS);
        const q = at.add(vec2(Math.cos(a) * r, Math.sin(a) * r).mul(spread).mul(focusSize)).toVar();
        sum.addAssign(vec4(frame.sample(q).rgb, 1).mul(outOfFocus(q).add(0.002)));
      }
      return vec4(sum.rgb.div(sum.a), 1);
    })();
    softQuad = new QuadMesh(soften);
    const last = lastPass();
    const soft = texture(softTarget.texture);
    const blurred = (spot) => {
      const sharp = finish(spot).toVar();
      return vec4(mix(sharp.rgb, soft.sample(spot.at).rgb, smoothstep(0, 0.3, outOfFocus(spot.at))), sharp.a);
    };
    last.fragmentNode = Fn(() => (crt ? crt.screen(blurred, screenOn) : blurred({ at: uv() })))();
    focusQuad = new QuadMesh(last);
  }

  const lastPass = () => {
    const m = new NodeMaterial();
    m.depthTest = false;
    m.depthWrite = false;
    // Finished display values in, finished display values out.
    m.userData.display = true;
    m.fog = false;
    return m;
  };
  const material = lastPass();
  // The finished texel at `at`. `atR` and `atB` are where the screen wants its red and blue read
  // (the aberration): the frame's own, under the occlusion and the spill worked out at `at`.
  const finish = ({ at, atR = at, atB = at }) => {
    const viewDepth = (offset) => viewDepthAt(at, offset);
    const occluded = !AO_ESTIMATE ? float(0) : occlusionTex ? occlusionTex.sample(at).r : occlusionAt(at);
    const colour = frame.sample(at).toVar();
    const shares = share.sample(at).toVar();
    const split = (atR === at ? colour.rgb : vec3(frame.sample(atR).r, colour.g, frame.sample(atB).b)).toVar();
    // The render scale's sharpen (game/gpusharpen.js), as a difference on the frame's own texel so
    // the screen's aberrated red and blue take it too.
    if (sharpen > 0) {
      const sharpened = rcas((x, y) => (x === 0 && y === 0 ? colour.rgb : frame.sample(at.add(texel.mul(vec2(x, y)))).rgb), sharpenAmount);
      split.assign(clamp(split.add(sharpened.sub(colour.rgb)), 0, 1));
    }

    // **The rim line**, on the pixels the paint marked (`rimShare`). One step toward the sun and
    // one up-screen across the frame's own depth: where the step lands on something further back
    // than this panel carried along the step, the pixel is on the body's lit edge.
    //
    // Three things are not the GLSL's, all because this runs after the car is drawn and not in it.
    // The panel's slope is the difference to the tap one step *back* (the GLSL has the triangle's
    // own depth derivatives). The colour is the pixel's own, taken to full strength, for the
    // paint's hue. And only the sun casts a line: a cop's bar lit the edges facing it.
    If(shares.g.greaterThan(0.02), () => {
      const z0 = viewDepth(vec2(0, 0)).toVar();
      const edge = (stride) => {
        const carried = z0.mul(2).sub(viewDepth(stride.negate()));
        return smoothstep(rimShape.x, rimShape.x.add(0.3), viewDepth(stride).sub(carried));
      };
      const linear = sRGBTransferEOTF(split).toVar();
      const hue = linear.div(max(max(linear.r, linear.g), max(linear.b, 1e-3)));
      const line = rimSun.mul(rimTint.w).mul(clamp(shares.g.mul(2).sub(1), 0, 1)).mul(edge(rimSunStep))
        .add(rimSky.mul(rimShape.y).mul(edge(rimUpStep)));
      split.assign(sRGBTransferOETF(linear.add(mix(rimTint.rgb, hue, rimShape.w).mul(line))));
    });

    // The frame is display-encoded, and the GLSL took the fill down before the encode.
    const keep = float(1).sub(shares.r.mul(amount).mul(occluded));
    const occludedColour = split.mul(pow(max(keep, 0.05), 1 / 2.2));
    // The spill is light in the picture, added in display space as the WebGL composite adds it.
    return vec4(glowChain ? occludedColour.add(glowChain.composite(at)) : occludedColour, colour.a);
  };
  material.fragmentNode = Fn(() => (crt ? crt.screen(finish, screenOn) : finish({ at: uv() })))();
  const quad = new QuadMesh(material);

  // The ink (game/gpuink.js): a third last pass, so switched off it costs the frame nothing. It
  // stands in for the garage's soft focus as well, since a blurred wall has no line to draw.
  let inkLook = null;
  let inkScene = null;
  const inker = ink ? createInk({ frame, share, viewDepthAt, depthAt: (at) => depth.sample(at).r }) : null;
  let inkQuad = null;
  if (inker) {
    const last = lastPass();
    const inked = (spot) => {
      // Read before `finish`, whose own first depth read is inside the rim's `If`: three declares a texture's
      // size where it is first wanted and trusts it from there on, so every read outside that branch had a
      // size of zero and the frame came out black everywhere but on the cars.
      const z0 = viewDepthAt(spot.at, vec2(0, 0)).toVar();
      const sharp = finish(spot).toVar();
      return vec4(inker.inked(spot.at, sharp.rgb, z0), sharp.a);
    };
    last.fragmentNode = Fn(() => (crt ? crt.screen(inked, screenOn) : inked({ at: uv() })))();
    inkQuad = new QuadMesh(last);
  }

  const size = new THREE.Vector2();
  const toSun = new THREE.Vector3();
  const ring = (camera, radius, out) => {
    const halfW = size.x / 2;
    const halfH = size.y / 2;
    out.set(
      Math.min(Math.max(radius / (camera.right - camera.left), MIN_RADIUS_TEXELS / halfW), MAX_RADIUS_TEXELS / halfW),
      Math.min(Math.max(radius / (camera.top - camera.bottom), MIN_RADIUS_TEXELS / halfH), MAX_RADIUS_TEXELS / halfH),
    );
  };

  // The depth texture carries a stencil too (the ghost outlines stamp their mask into it), and
  // WebGPU will not bind a view of both aspects for sampling: the bind group fails validation and
  // the frame comes out black. three r180 always asks for every aspect, so the view it asks this
  // one texture for, when binding it, is narrowed to depth here. Per GPUTexture, so again after a
  // resize has made a new one.
  const depthOnly = () => {
    const gpu = renderer.backend.get(depthTexture).texture;
    if (!gpu || gpu.depthOnlyViews) return;
    gpu.depthOnlyViews = true;
    const createView = gpu.createView.bind(gpu);
    // The binding's request names a dimension; the render pass's does not, and needs both aspects.
    gpu.createView = (descriptor) => createView(
      descriptor?.dimension ? { ...descriptor, aspect: 'depth-only' } : descriptor);
  };

  return {
    target,
    setStrength(value) { amount.value = value; },
    /** One of `INK_LOOKS`, or null for the frame as it is; `scene` is what the speed lines aim from. */
    setInk(look, scene = null) { inkLook = look; inkScene = scene; },
    /** `{ sharp, soft, size }` round what is `distance` from the camera, or null for the whole frame sharp. */
    setFocus(range, distance = 0) {
      focused = Boolean(range);
      if (!range) return;
      if (!focusQuad) buildFocus();
      focusRange.value.set(range.sharp, range.soft);
      focusAt.value = distance;
      focusRadius = range.size;
    },
    /** The sun, for the rim line: built before the scene is, so handed over once it exists. */
    setSun(light) { sunLight = light; },
    /** Draw `draw()` (the scene, to whatever target is current) into the frame's own target. */
    begin() {
      renderer.getDrawingBufferSize(size);
      texel.value.set(1 / size.x, 1 / size.y);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      // Rounded up, so the last column and row of the frame still have a texel of their own.
      const halfW = Math.ceil(size.x / 2);
      const halfH = Math.ceil(size.y / 2);
      if (aoTarget && (aoTarget.width !== halfW || aoTarget.height !== halfH)) aoTarget.setSize(halfW, halfH);
      glowChain?.resize(size.x, size.y);
      renderer.setMRT(layout);
      renderer.setRenderTarget(target);
    },
    /**
     * Occlude and put the frame on `destination` (null is the canvas). `screen: false` for a frame
     * something else finishes: the CRT screen is then that pass's to draw.
     */
    end(camera, destination = null, { screen = true } = {}) {
      renderer.setMRT(null);
      screenOn.value = screen ? 1 : 0;
      // `zoom` scales the frustum the projection actually uses.
      const view = {
        right: camera.right / camera.zoom, left: camera.left / camera.zoom,
        top: camera.top / camera.zoom, bottom: camera.bottom / camera.zoom,
      };
      ring(view, RING_TIGHT, tight.value);
      ring(view, RING_BROAD, broad.value);
      depthScale.value = camera.far - camera.near;
      if (sunLight) {
        // `directLight.direction.xy`: toward the sun in view space, y up; texture coordinates run down.
        toSun.copy(sunLight.position).sub(sunLight.target.position).transformDirection(camera.matrixWorldInverse);
        const across = Math.hypot(toSun.x, toSun.y);
        // The GLSL's width is in texels of its half-resolution prepass, capped in world units so
        // it stays a line when the camera pulls out (RIM_MAX_WORLD, util/geo.js).
        const texels = Math.min(rimShape.value.z * 2, RIM_MAX_WORLD * size.x / (view.right - view.left));
        if (across > 1e-3) rimSunStep.value.set(toSun.x / across * texels / size.x, -toSun.y / across * texels / size.y);
        else rimSunStep.value.set(0, 0);
        rimUpStep.value.set(0, -texels / size.y);
        rimSun.value.copy(sunLight.color).multiplyScalar(sunLight.intensity);
        rimSunLuma.value = Math.max(0.2126 * rimSun.value.r + 0.7152 * rimSun.value.g + 0.0722 * rimSun.value.b, 1e-4);
      }
      depthOnly();
      if (aoQuad) {
        renderer.setRenderTarget(aoTarget);
        aoQuad.render(renderer);
      }
      glowChain?.render(target.width, target.height);
      const inking = inkQuad && inkLook;
      if (inking) inker.update(inkLook, camera, size.x, size.y, renderer.getPixelRatio(), inkScene);
      if (focused && !inking) {
        const [w, h] = [Math.ceil(size.x / 2), Math.ceil(size.y / 2)];
        if (softTarget.width !== w || softTarget.height !== h) softTarget.setSize(w, h);
        // Of the short side, so an upright phone is not a smear.
        const r = focusRadius * Math.min(size.x, size.y);
        focusSize.value.set(r / size.x, r / size.y);
        renderer.setRenderTarget(softTarget);
        softQuad.render(renderer);
      }
      renderer.setRenderTarget(destination);
      (inking ? inkQuad : focused ? focusQuad : quad).render(renderer);
      renderer.setRenderTarget(null);
    },
  };
}
