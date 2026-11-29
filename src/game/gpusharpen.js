/**
 * The render scale's sharpen: the city drawn into a target at the drawing buffer's size, and one
 * full-screen triangle puts it on the canvas through a contrast-adaptive sharpen.
 *
 * **Why a sharpen and not an upscale.** The canvas is already smaller than the screen: an iPhone is
 * 3x and Regular draws at 2x, so the OS compositor has always stretched the frame by 1.5 with a
 * bilinear filter, for free. Drawing at 1.7x (`?scale`, `getRenderScale` in util/shot.js) only
 * changes that stretch to 1.76. An upscale in here would mean a canvas at the screen's full 3x — 2.25 times the
 * pixels of 2x written every frame by this pass alone, which is most of what the lower scale saved —
 * and a second resample on top of the compositor's if it stopped short of 3x. So the scale is a
 * smaller canvas, the compositor does the one stretch it was doing anyway, and this pass only puts
 * back some of the edge contrast the stretch takes off, at the canvas's own size.
 *
 * **The filter is AMD's RCAS** (FidelityFX FSR 1, the sharpen half), restated in TSL: a plus of
 * four neighbours, and a negative lobe on them sized per channel so the result can never leave the
 * range the five taps span. That limit is what keeps it from ringing — an unsharp mask on a hard
 * low-poly edge draws a halo, RCAS cannot. It runs on the display-encoded frame, which is what FSR
 * expects too (it sharpens perceptual values, not light).
 *
 * WebGPU only. This pass is for a frame that goes straight to the canvas; where the occlusion target
 * (game/gpuframe.js) is on, its last pass runs the same filter (`rcas`) and this one is not built.
 */
import * as THREE from 'three';
import { NodeMaterial, QuadMesh } from 'three/webgpu';
import { Fn, clamp, float, max, min, texture, uniform, uv, vec2, vec4 } from 'three/tsl';

/** RCAS's own ceiling on the lobe: 1/4 − 1/16. At 1 the filter is at it. */
const LOBE_LIMIT = 0.1875;

/**
 * RCAS on the texel `tap(0, 0)` names, `tap(x, y)` reading its neighbours a texel away. Shared with
 * the occlusion's last pass (game/gpuframe.js), which sharpens on its way to the canvas instead.
 */
export function rcas(tap, strength) {
  const e = tap(0, 0).toVar();
  const b = tap(0, -1).toVar();
  const d = tap(-1, 0).toVar();
  const f = tap(1, 0).toVar();
  const h = tap(0, 1).toVar();
  const lo = min(min(b, d), min(f, h)).toVar();
  const hi = max(max(b, d), max(f, h)).toVar();
  // The largest negative lobe that keeps every channel inside [0, 1]: pulled down toward 0 by the
  // darkest neighbour, up toward 1 by the brightest.
  const hitMin = lo.div(hi.mul(4).max(1e-4));
  const hitMax = float(1).sub(hi).div(lo.mul(4).sub(4).min(-1e-4));
  const perChannel = max(hitMin.negate(), hitMax);
  const lobe = clamp(max(max(perChannel.r, perChannel.g), perChannel.b), -LOBE_LIMIT, 0).mul(strength);
  return clamp(b.add(d).add(f).add(h).mul(lobe).add(e).div(lobe.mul(4).add(1)), 0, 1);
}

export function createGpuSharpen(renderer, { amount = 0.5, samples = 0 } = {}) {
  // Stencil for the ghost outlines (geometry/ghostoutline.js), depth for everything.
  const target = new THREE.RenderTarget(1, 1, { samples, depthBuffer: true, stencilBuffer: true });
  target.texture.name = 'sharpen-source';
  const texel = uniform(new THREE.Vector2());
  const strength = uniform(amount);

  const frame = texture(target.texture);
  const tap = (x, y) => frame.sample(uv().add(texel.mul(vec2(x, y)))).rgb;

  const material = new NodeMaterial();
  material.depthTest = false;
  material.depthWrite = false;
  material.fog = false;
  // Finished display values in, finished display values out (installNodeGrade, game/gpufog.js).
  material.userData.display = true;
  material.fragmentNode = Fn(() => vec4(rcas(tap, strength), 1))();
  const quad = new QuadMesh(material);
  const size = new THREE.Vector2();

  return {
    target,
    setAmount(value) { strength.value = value; },
    /** Aim the renderer at the target, sized to the canvas's own drawing buffer. */
    begin() {
      renderer.getDrawingBufferSize(size);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      texel.value.set(1 / size.x, 1 / size.y);
      renderer.setRenderTarget(target);
    },
    /** Sharpen onto `destination` (null is the canvas). */
    end(destination = null) {
      renderer.setRenderTarget(destination);
      quad.render(renderer);
      renderer.setRenderTarget(null);
    },
  };
}
